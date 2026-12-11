import { expect, test } from './banc.js';

/*
 * L'en-tête du site tient dans la largeur de l'écran, du plus petit téléphone au bureau : ni la marque ni le menu ne
 * débordent. Entre 420 et 459 px, il débordait de 12 px (430 px, iPhone Pro Max) : le bandeau large y restait trop
 * tôt.
 */

const LARGEURS = [320, 360, 375, 393, 412, 430, 440, 459, 481, 520, 760];

test.describe('sur bureau', { tag: '@bureau' }, () => {
	for (const largeur of LARGEURS)
		test(`à ${largeur} px, l’en-tête ne déborde pas`, async ({ page }) => {
			await page.setViewportSize({ width: largeur, height: 800 });
			await page.goto('/a-propos');
			const entete = page.getByRole('banner');
			await expect(entete.getByRole('link', { name: 'À propos' })).toBeVisible();
			const { defile, ecran } = await entete.evaluate((h) => ({
				defile: h.scrollWidth,
				ecran: document.documentElement.clientWidth
			}));
			expect(defile).toBeLessThanOrEqual(ecran);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(largeur);
		});
});
