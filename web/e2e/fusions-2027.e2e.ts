import { readFileSync } from 'node:fs';
import { arriver, expect, test } from './banc.js';

/* Vérifications #198 sur le site construit, en aperçu ou après la bascule.
 * La suite de 2026 continue de tourner ; les scénarios sont actifs dès que les nouvelles fiches existent.
 */
const index: { bfs: number }[] = JSON.parse(readFileSync(new URL('../build/communes.json', import.meta.url), 'utf8'));
const actif = index.some((c) => c.bfs === 5940);

test.describe('fusions de communes de 2027', { tag: '@bureau' }, () => {
	test.skip(!actif, 'Les nouvelles communes ne sont pas encore dans le site construit.');

	test('les quatre fiches communes montrent leurs anciennes communes', async ({ page }, info) => {
		for (const [slug, nom, anciens] of [
			['la-vallee-de-joux', 'La Vallée de Joux', ["L'Abbaye", 'Le Chenit', 'Le Lieu']],
			['mathod-suscevaz', 'Mathod-Suscévaz', ['Mathod', 'Suscévaz']],
			['lucens', 'Lucens', ['Curtilles']],
			['gimel', 'Gimel', ['Saint-Oyens', 'Saubraz']]
		] as const) {
			await arriver(page, '/commune/' + slug);
			await expect(page.getByRole('heading', { name: nom, exact: true })).toBeVisible();
			const enTete = page.getByText(/Anciennes? communes?\s*:/);
			await expect(enTete).toBeVisible();
			for (const ancien of anciens) {
				await expect(enTete).toContainText(ancien);
			}
			await page.screenshot({ path: info.outputPath(slug + '.png'), animations: 'disabled' });
		}
	});

	test('une ancienne adresse propose la bonne fiche commune', async ({ page }, info) => {
		for (const [slug, ancien, nouvelle] of [
			['le-lieu', 'Le Lieu', 'La Vallée de Joux'],
			['curtilles', 'Curtilles', 'Lucens'],
			['saubraz', 'Saubraz', 'Gimel'],
			['suscevaz', 'Suscévaz', 'Mathod-Suscévaz']
		] as const) {
			await page.goto('/commune/' + slug);
			const phrase = page.getByText(ancien + ' fait partie de ' + nouvelle + ' depuis 2027', { exact: false });
			await expect(phrase).toBeVisible();
			await expect(phrase.getByRole('link', { name: /voir la fiche/ })).toBeVisible();
			if (slug === 'le-lieu') {
				await page.screenshot({ path: info.outputPath('ancienne-adresse.png'), animations: 'disabled' });
			}
			await phrase.getByRole('link').click();
			await expect(page.getByRole('heading', { name: nouvelle, exact: true })).toBeVisible();
		}
	});

	test('la Recherche relie les anciennes communes aux nouvelles', async ({ page }, info) => {
		await arriver(page, '/');
		const recherche = page.getByRole('searchbox');
		await recherche.fill('Curtilles');
		const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
		const lucens = resultats.getByRole('button', { name: /Curtilles.*Lucens/ });
		await expect(lucens).toBeVisible();
		await page.screenshot({ path: info.outputPath('recherche-curtilles.png'), animations: 'disabled' });
		await lucens.click();
		await expect(page.getByRole('heading', { name: 'Lucens', exact: true })).toBeVisible();
		await recherche.fill('Suscévaz');
		// Le nom actuel contient déjà l'ancien : la Recherche ne le propose pas une seconde fois.
		const mathod = resultats.getByRole('button', { name: /^Commune\s*Mathod-Suscévaz$/ });
		await expect(mathod).toBeVisible();
		await mathod.click();
		await expect(page.getByRole('heading', { name: 'Mathod-Suscévaz', exact: true })).toBeVisible();
	});

	test('la Couverture contient les 294 communes, sans les anciennes', async ({ page }, info) => {
		await page.goto('/couverture');
		const tableau = page.locator('table.tableau');
		await expect(tableau.locator('tbody tr')).toHaveCount(294);
		await expect(tableau.getByRole('link', { name: 'Mathod-Suscévaz', exact: true })).toBeVisible();
		await expect(tableau.getByRole('link', { name: 'Suscévaz', exact: true })).toHaveCount(0);
		const mathod = tableau.getByRole('link', { name: 'Mathod-Suscévaz', exact: true });
		await mathod.scrollIntoViewIfNeeded();
		await page.screenshot({ path: info.outputPath('couverture.png'), animations: 'disabled' });
	});
});
