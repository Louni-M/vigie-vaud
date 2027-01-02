import { arriver, expect, test } from './banc.js';

/*
 * La fiche ouverte selon l'écran : sa barre d'onglets, ses cibles au doigt, et le message d'un élément introuvable.
 */

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('l’onglet choisi reste en vue quand la fenêtre rétrécit', async ({ page }) => {
		await arriver(page, '/commune/morges?onglet=incidents');
		const onglet = page.getByRole('tab', { selected: true });
		await expect(onglet).toHaveText('Incidents');
		await page.setViewportSize({ width: 320, height: 720 });
		await expect(page.getByRole('button', { name: 'Détail' })).toBeVisible();
		await expect(onglet).toBeInViewport({ ratio: 0.9 });
	});

	test('l’onglet choisi désigne son panneau, et les autres n’en désignent aucun', async ({ page }) => {
		await arriver(page, '/commune/pully');
		const designes = await page.getByRole('tab').evaluateAll((onglets) =>
			onglets.map((o) => {
				const id = o.getAttribute('aria-controls');
				return [o.getAttribute('aria-selected'), id === null ? null : document.getElementById(id)?.getAttribute('role')];
			})
		);
		expect(designes.filter(([choisi]) => choisi === 'true')).toEqual([['true', 'tabpanel']]);
		expect(designes.filter(([choisi]) => choisi === 'false').every(([, panneau]) => panneau === null)).toBe(true);
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('un dossier introuvable est dit dans la vue affichée : la fiche, puis la carte', async ({ page }) => {
		await arriver(page, '/commune/pully?d=999999');
		const avis = page.getByText('Aucun dossier n° 999999.').filter({ visible: true });
		await expect(page.getByRole('heading', { name: 'Pully', level: 2 })).toBeVisible();
		await expect(avis).toHaveCount(1);
		await page.getByRole('button', { name: 'Carte', exact: true }).click();
		await expect(avis).toHaveCount(1);
		await page.getByRole('button', { name: 'Masquer ce message' }).click();
		await expect(avis).toHaveCount(0);
	});

	// Oron porte dix anciennes communes : son en-tête est le plus haut. Couché, un petit téléphone garde 212 px de fiche.
	for (const [width, height, slug] of [
		[568, 320, 'oron'],
		[667, 375, 'pully'],
		[812, 375, 'chateau-d-oex']
	] as const)
		test(`à ${width} × ${height}, la fiche se lit et se touche`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await arriver(page, `/commune/${slug}?onglet=meteo`);
			await expect(page.locator('.heures')).toBeAttached();
			for (const cible of [page.getByRole('button', { name: /^Fermer la fiche/ }), ...(await page.getByRole('tab').all())]) {
				const boite = (await cible.boundingBox())!;
				expect(boite.height, 'hauteur de la cible').toBeGreaterThanOrEqual(44);
				expect(await cible.evaluate((e) => e.scrollHeight <= e.clientHeight), 'texte entier').toBe(true);
			}
			// Le contenu de l'onglet vient sous la barre en faisant défiler la fiche, et la barre reste en vue.
			await page.locator('.heures').scrollIntoViewIfNeeded();
			await expect(page.locator('.heures')).toBeInViewport();
			await expect(page.getByRole('tab', { selected: true })).toBeInViewport();
		});
});
