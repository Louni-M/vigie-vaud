import type { Page } from '@playwright/test';
import { arriver, centreDeLaCarte, expect, test } from './banc.js';

/*
 * « Autour de moi » : la carte va à la position de l'appareil, qui ne quitte pas l'appareil (page Protection des
 * données). L'adresse de la page partirait chez l'hébergeur au rechargement, et chez qui reçoit le lien : la position
 * n'y entre pas. Coordonnées inventées.
 */

const POSITION = { latitude: 46.51234, longitude: 6.66432 };

/** Toutes les adresses de page demandées au serveur, et toutes celles qu'écrit l'historique. */
async function releverAdresses(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { adresses: string[] };
		w.adresses = [];
		for (const nom of ['pushState', 'replaceState'] as const) {
			const ecrire = history[nom].bind(history);
			history[nom] = (etat: unknown, titre: string, url?: string | URL | null) => {
				if (url != null) w.adresses.push(String(url));
				return ecrire(etat, titre, url);
			};
		}
	});
	return () => page.evaluate(() => (window as unknown as { adresses: string[] }).adresses);
}

test('la position n’entre pas dans l’adresse, ni à l’arrivée sur elle, ni après un zoom', async ({ context, page }) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation(POSITION);
	const adresses = await releverAdresses(page);
	await arriver(page, '/?affichage=carte');
	await expect(page.locator('#carte .maplibregl-ctrl-attrib')).toBeAttached();
	if (test.info().project.name === 'telephone') await page.getByRole('searchbox').click();
	await page.getByRole('button', { name: 'Autour de moi' }).click();
	await expect(page.getByRole('button', { name: 'Annuler' })).toBeHidden();
	await page.waitForTimeout(1000);
	await page.getByRole('button', { name: 'Zoom avant' }).click();
	await page.waitForTimeout(1000);

	expect((await adresses()).filter((a) => a.includes('vue='))).toEqual([]);

	// La carte y est pourtant allée : déplacée plus loin par le visiteur, sa vue est à Pully, et entre dans l'adresse.
	const [x, y] = await centreDeLaCarte(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 150, y - 200, { steps: 5 });
	await page.mouse.up();
	await expect(page).toHaveURL(/vue=46\.5\d+,6\.6\d+,16\.00/);
	expect(page.url()).not.toContain('46.51234');
});

test.describe('sur bureau', { tag: '@bureau' }, () => {
	const REPRISES: [string, (page: Page) => Promise<unknown>][] = [
		['le choix d’une rubrique', (p) => p.locator('.sommaire [data-rubrique="routes"]').click()],
		['une saisie', (p) => p.getByRole('searchbox').fill('Morges')],
		['Échap dans le champ', (p) => p.getByRole('searchbox').press('Escape')]
	];
	for (const [quoi, reprendre] of REPRISES)
		test(`une position qui arrive après ${quoi} est ignorée`, async ({ page }) => {
			await page.addInitScript((coords) => {
				navigator.geolocation.getCurrentPosition = (ok) =>
					addEventListener('position-factice', () => ok({ coords } as GeolocationPosition), { once: true });
			}, POSITION);
			await arriver(page, '/');
			const bouton = page.getByRole('button', { name: /Autour de moi|Localisation en cours/ });
			await bouton.click();
			await expect(bouton).toBeDisabled();

			await reprendre(page);
			await expect(bouton).toBeEnabled();
			await page.evaluate(() => dispatchEvent(new Event('position-factice')));
			await page.waitForTimeout(500);
			await expect(page.getByRole('searchbox')).not.toHaveValue('Votre position');
		});
});
