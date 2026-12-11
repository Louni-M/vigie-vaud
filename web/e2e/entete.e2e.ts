import { expect, test } from './banc.js';

/*
 * L'en-tête du site tient dans la largeur de l'écran, du plus petit téléphone au bureau : ni la marque ni le menu ne
 * débordent. Entre 420 et 459 px, il débordait de 12 px (430 px, iPhone Pro Max) : le bandeau large y restait trop
 * tôt. L'en-tête est en police système : sa largeur change d'un système à l'autre (498 px pour le bandeau large sous
 * Linux, 459 sous Windows). Chaque largeur est donc essayée aussi avec une police large, DejaVu Sans ou Verdana, de
 * la même famille.
 */

const LARGEURS = [320, 360, 375, 393, 412, 430, 440, 459, 481, 520, 760];
const POLICES = [
	{ nom: 'système', css: '' },
	{ nom: 'large', css: `:root { --font-display: 'DejaVu Sans', Verdana, sans-serif !important; }` }
];

test.describe('sur bureau', { tag: '@bureau' }, () => {
	for (const police of POLICES)
		for (const largeur of LARGEURS)
			test(`à ${largeur} px, en police ${police.nom}, l’en-tête ne déborde pas`, async ({ page }) => {
				await page.setViewportSize({ width: largeur, height: 800 });
				await page.goto('/a-propos');
				if (police.css) await page.addStyleTag({ content: police.css });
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
