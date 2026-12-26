const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const { chromium } = require( 'playwright' );
const base = new URL( process.env.PCP_WP_URL || 'http://127.0.0.1:9410' );
assert.ok( [ '127.0.0.1', 'localhost', '[::1]' ].includes( base.hostname ) && ! base.username && ! base.password );
const report = { cases: [] };
async function main() {
	const browser = await chromium.launch( { headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE } );
	try {
		const page = await browser.newPage();
		await page.route( '**/*', ( route ) => new URL( route.request().url() ).origin === base.origin ? route.continue() : route.abort() );
		await page.goto( new URL( '/wp-login.php', base ).href );
		await page.locator( '#user_login' ).fill( process.env.PCP_WP_USER );
		await page.locator( '#user_pass' ).fill( process.env.PCP_WP_PASSWORD );
		await Promise.all( [ page.waitForURL( '**/wp-admin/**' ), page.locator( '#wp-submit' ).click() ] );
		await page.goto( new URL( '/wp-admin/tools.php?page=plugin-check', base ).href );
		const plugin = page.locator( '#plugin-check__plugins-dropdown' );
		const button = page.locator( '#plugin-check__submit' );
		const warning = page.locator( '#plugin-check__runtime-notice' );
		const result = page.locator( '#plugin-check__results' );
		await plugin.selectOption( 'inactive-fixture/load.php' );
		await page.evaluate( () => {
			window.pcpQaLiveAnnouncements = [];
			new MutationObserver( ( records ) => {
				for ( const record of records ) {
					const parent = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
					const region = parent?.closest( '[aria-live]' );
					if ( region && region.textContent.trim() ) {
						window.pcpQaLiveAnnouncements.push( { live: region.getAttribute( 'aria-live' ), text: region.textContent.trim() } );
					}
				}
			} ).observe( document.body, { subtree: true, childList: true, characterData: true } );
		} );
		async function scan( category, expectedWarning ) {
			const entry = { category, pass: false };
			report.cases.push( entry );
			try {
				for ( const box of await page.locator( 'input[name=categories]' ).all() ) {
					await box.setChecked( ( await box.getAttribute( 'value' ) ) === category );
				}
				for ( const box of await page.locator( 'input[name=types]' ).all() ) await box.check();
				const discovery = page.waitForResponse( ( r ) => r.url().includes( '/wp-admin/admin-ajax.php' ) && ( r.request().postData() || '' ).includes( 'plugin_check_get_checks_to_run' ) );
				await page.evaluate( () => window.pcpQaLiveAnnouncements.splice( 0 ) );
				await button.focus();
				assert.equal( await button.evaluate( ( el ) => el === document.activeElement ), true );
				await button.press( 'Space' );
				const response = await discovery;
				const data = await response.json();
				entry.discovery = { status: response.status(), checks: data.data?.checks, notice: data.data?.runtime_checks_notice };
				await page.waitForFunction( () => ! document.querySelector( '#plugin-check__submit' ).disabled, undefined, { timeout: 180000 } );
				entry.visible = await warning.isVisible();
				entry.warning = await warning.textContent();
				entry.a11y = { ariaSnapshot: await warning.ariaSnapshot(), liveMessages: await page.evaluate( () => window.pcpQaLiveAnnouncements.filter( ( x ) => /Runtime checks cannot run/.test( x.text ) ) ), keyboardActivation: true, hidden: await warning.getAttribute( 'hidden' ) !== null };
				entry.complete = await result.getByText( /Checks complete\./ ).count() > 0;
				assert.equal( response.status(), 200 );
				assert.equal( data.success, true );
				assert.equal( entry.visible, expectedWarning );
				assert.equal( Boolean( entry.discovery.notice ), expectedWarning );
				if ( expectedWarning ) {
					assert.match( entry.warning, /inactive/ );
					assert.match( entry.a11y.ariaSnapshot, /Runtime checks cannot run/ );
					assert.ok( entry.a11y.liveMessages.some( ( x ) => /inactive/.test( x.text ) && x.live === 'polite' ), 'Expected polite live-region announcement' );
					assert.equal( entry.a11y.hidden, false );
				} else {
					assert.equal( entry.a11y.hidden, true );
					assert.deepEqual( entry.a11y.liveMessages, [] );
				}
				assert.ok( entry.complete );
				entry.pass = true;
			} catch ( error ) { entry.error = error.message; }
			console.log( JSON.stringify( entry ) );
		}
		await scan( 'performance', true );
		await scan( 'security', false );
		await scan( 'new_category', true );
	} finally {
		await browser.close();
		fs.writeFileSync( process.env.PCP_QA_LOG, JSON.stringify( report, null, 2 ) + '\n' );
	}
	if ( report.cases.length !== 3 || report.cases.some( ( item ) => ! item.pass ) ) process.exitCode = 1;
}
main().catch( ( e ) => { console.error( e.message ); process.exitCode = 1; } );
