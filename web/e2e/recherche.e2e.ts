import type { Page, Route } from '@playwright/test';
import { ADRESSE, arriver, expect, test } from './banc.js';

/*
 * Parcourir la Recherche au clavier : « Pully » donne la commune (liste locale), ses deux Gares (couche Trains, Pully
 * et Pully-Nord), puis une adresse (faux service de swisstopo). Les flèches vont du champ aux résultats et d'un
 * résultat à l'autre, Entrée choisit.
 *
 * On ne vérifie que ce que voit la personne : la Recherche plein écran du téléphone passe par l'historique, et la façon
 * dont elle le fait est appelée à changer (#205).
 */

/** Les résultats de « Pully » : la commune en tête, ses deux Gares, l'adresse en dernier. */
const RESULTATS_PULLY = 4;

const SWISSTOPO = '**/SearchServer?**';

/** Retient les réponses à `adresse` jusqu'à `rendre` ; `demandee` attend la première requête. */
async function retenir(page: Page, adresse: string) {
	const rendue = Promise.withResolvers<void>();
	await page.route(adresse, async (route: Route) => {
		await rendue.promise;
		await route.fallback();
	});
	return { demandee: page.waitForRequest(adresse), rendre: () => rendue.resolve() };
}

/** Tape « Pully » dans le champ qui a le focus, et parcourt les résultats au clavier, jusqu'à la commune. */
async function parcourir(page: Page) {
	const champ = page.getByRole('searchbox');
	await page.keyboard.type('Pully');
	const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
	const commune = resultats.getByRole('button', { name: /^Commune\s*Pully$/ });
	const adresse = resultats.getByRole('button', { name: new RegExp(`^Adresse\\s*${ADRESSE}$`) });
	// L'adresse n'arrive qu'après le délai de saisie et la réponse du service.
	await expect(adresse).toBeVisible();
	await expect(resultats.getByRole('button')).toHaveCount(RESULTATS_PULLY);
	await expect(resultats.getByRole('button', { name: /^Trains\s*Gare Pully · Pully$/ })).toBeVisible();

	await page.keyboard.press('ArrowDown');
	await expect(commune).toBeFocused();
	for (let i = 1; i < RESULTATS_PULLY; i++) await page.keyboard.press('ArrowDown');
	await expect(adresse).toBeFocused();
	// Au bout de la liste, la flèche bas reste sur le dernier résultat.
	await page.keyboard.press('ArrowDown');
	await expect(adresse).toBeFocused();
	for (let i = 1; i < RESULTATS_PULLY; i++) await page.keyboard.press('ArrowUp');
	await expect(commune).toBeFocused();
	// Du premier résultat, la flèche haut remonte au champ.
	await page.keyboard.press('ArrowUp');
	await expect(champ).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(commune).toBeFocused();
}

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('les flèches parcourent les résultats, Entrée ouvre la fiche de la commune et rend le focus au champ', async ({
		page
	}) => {
		await arriver(page, '/');
		const champ = page.getByRole('searchbox');
		await champ.focus();

		await parcourir(page);
		await page.keyboard.press('Enter');

		await expect(page.getByRole('heading', { name: 'Pully', level: 2 })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Résultats de recherche' })).toBeHidden();
		await expect(champ).toHaveValue('Pully');
		await expect(champ).toBeFocused();
	});

	test('Échap ferme la liste ; le champ garde son texte et le focus', async ({ page }) => {
		await arriver(page, '/');
		const champ = page.getByRole('searchbox');
		await champ.focus();
		await page.keyboard.type('Pully');
		const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
		await expect(resultats.getByRole('button')).toHaveCount(RESULTATS_PULLY);

		await page.keyboard.press('Escape');
		await expect(resultats).toBeHidden();
		await expect(champ).toHaveValue('Pully');
		await expect(champ).toBeFocused();
	});

	test('Échap sur un résultat rend le focus au champ sans rouvrir la liste', async ({ page }) => {
		await arriver(page, '/');
		const champ = page.getByRole('searchbox');
		await champ.focus();
		await page.keyboard.type('Pully');
		const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
		await expect(resultats.getByRole('button')).toHaveCount(RESULTATS_PULLY);
		await page.keyboard.press('ArrowDown');
		await expect(resultats.getByRole('button').first()).toBeFocused();

		await page.keyboard.press('Escape');
		await expect(champ).toBeFocused();
		await expect(resultats).toBeHidden();
	});

	test('un n° de dossier se trouve sans rien envoyer à la recherche d’adresses', async ({ page }) => {
		const envois: string[] = [];
		page.on('request', (r) => {
			if (r.url().includes('SearchServer')) envois.push(new URL(r.url()).searchParams.get('searchText')!);
		});
		await arriver(page, '/');
		await page.getByRole('searchbox').fill('260101');
		await expect(page.getByRole('button', { name: /Dossier CAMAC n° 260101/ })).toBeVisible();
		// La saisie suivante, elle, part : le délai de la première est passé sans requête.
		await page.getByRole('searchbox').fill('Pully');
		await expect(page.getByRole('button', { name: new RegExp(`^Adresse\\s*${ADRESSE}$`) })).toBeVisible();
		expect(envois).toEqual(['Pully']);
	});

	test('les Gares chargées après les adresses s’ajoutent à la liste, sans nouvelle frappe', async ({ page }) => {
		const gares = await retenir(page, '**/gares.json');
		await arriver(page, '/');
		await page.getByRole('searchbox').fill('Pully');
		const boutons = page.getByRole('list', { name: 'Résultats de recherche' }).getByRole('button');
		await expect(boutons).toHaveCount(RESULTATS_PULLY - 2);
		// L'adresse a le focus : elle le garde quand les Gares arrivent au-dessus d'elle.
		const adresse = page.getByRole('button', { name: new RegExp(`^Adresse\\s*${ADRESSE}$`) });
		await adresse.focus();
		gares.rendre();
		await expect(boutons).toHaveCount(RESULTATS_PULLY);
		await expect(adresse).toBeFocused();
	});

	test('une réponse illisible de la recherche d’adresses la dit indisponible, et non « Aucun résultat »', async ({
		page
	}) => {
		await page.route(SWISSTOPO, (r) =>
			r.fulfill({ json: { error: 'format inattendu' }, headers: { 'Access-Control-Allow-Origin': '*' } })
		);
		await arriver(page, '/');
		await page.getByRole('searchbox').fill('Rue de la Gare 100');
		await expect(page.getByText('La recherche d’adresses est indisponible pour le moment.')).toBeVisible();
		await expect(page.getByText(/^Aucun résultat/)).toHaveCount(0);
	});

	test.describe('Entrée pendant que les adresses se cherchent', () => {
		test('choisit l’adresse quand elle arrive, que la recherche soit déjà partie ou non', async ({ page }) => {
			for (const attendre of [false, true]) {
				const adresses = await retenir(page, SWISSTOPO);
				await arriver(page, '/');
				const champ = page.getByRole('searchbox');
				await champ.fill('Avenue de l’Essai');
				if (attendre) await adresses.demandee;
				await champ.press('Enter');
				adresses.rendre();
				await expect(page).toHaveURL(/vue=46\.51010,6\.66020/);
				await expect(champ).toHaveValue(ADRESSE);
			}
		});

		test('ne choisit plus rien une fois la saisie reprise, la liste fermée ou une rubrique ouverte', async ({ page }) => {
			const reprises: ((p: Page) => Promise<unknown>)[] = [
				(p) => p.getByRole('searchbox').fill('Avenue de la'),
				(p) => p.getByRole('searchbox').press('Escape'),
				// Le focus passe au bouton « Autour de moi », puis sort de la Recherche : la liste se ferme.
				async (p) => {
					await p.keyboard.press('Tab');
					await p.keyboard.press('Tab');
					await p.waitForTimeout(300);
				},
				(p) => p.locator('.sommaire [data-rubrique="routes"]').click()
			];
			for (const reprendre of reprises) {
				const adresses = await retenir(page, SWISSTOPO);
				await arriver(page, '/');
				const champ = page.getByRole('searchbox');
				await champ.fill('Avenue de l’Essai');
				await champ.press('Enter');
				await adresses.demandee;
				await reprendre(page);
				const reponse = page.waitForResponse(SWISSTOPO);
				adresses.rendre();
				await reponse;
				await page.waitForTimeout(500);
				await expect(page).not.toHaveURL(/vue=/);
				await expect(champ).not.toHaveValue(ADRESSE);
			}
		});
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('la Recherche plein écran se parcourt au clavier ; Entrée la referme sur l’aperçu de la commune', async ({
		page
	}) => {
		await arriver(page, '/?affichage=carte');
		await page.getByRole('searchbox').click();
		await expect(page.getByRole('button', { name: 'Annuler' })).toBeVisible();
		await expect(page.getByRole('searchbox')).toBeFocused();

		await parcourir(page);
		await page.keyboard.press('Enter');

		await expect(page.getByRole('button', { name: 'Annuler' })).toBeHidden();
		await expect(page.getByRole('button', { name: /^Pully · (.+ · )?Voir la fiche/ })).toBeVisible();
		await expect(page.getByRole('searchbox')).toHaveValue('Pully');
	});

	test('une adresse choisie depuis les Sujets s’affiche sur la carte', async ({ page }) => {
		await arriver(page, '/');
		await page.getByRole('searchbox').click();
		await page.keyboard.type('Pully');
		await page.getByRole('button', { name: new RegExp(`^Adresse\\s*${ADRESSE}$`) }).click();

		await expect(page).toHaveURL(/vue=46\.51010,6\.66020/);
		await expect(page.getByRole('button', { name: 'Carte', exact: true })).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('#carte canvas')).toBeVisible();
	});

	test('la tabulation ne sort pas de la Recherche plein écran vers le sommaire qu’elle couvre', async ({ page }) => {
		await arriver(page, '/');
		const permis = page.locator('[data-rubrique=permis]');
		await expect(permis).toBeVisible();
		await page.getByRole('searchbox').click();
		await expect(page.getByRole('button', { name: 'Annuler' })).toBeVisible();
		await expect(permis).toBeHidden();
		for (let i = 0; i < 6; i++) {
			await page.keyboard.press('Tab');
			const dehors = await page.evaluate(
				() => document.activeElement !== document.body && !document.activeElement!.closest('.recherche')
			);
			expect(dehors, `tabulation ${i + 1}`).toBe(false);
		}
	});

	test('le retour du navigateur referme la Recherche plein écran sans rien ouvrir', async ({ page }) => {
		await arriver(page, '/?affichage=carte');
		await page.getByRole('searchbox').click();
		await page.keyboard.type('Pully');
		const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
		await expect(resultats.getByRole('button')).toHaveCount(RESULTATS_PULLY);

		await page.goBack();

		await expect(page.getByRole('button', { name: 'Annuler' })).toBeHidden();
		await expect(page.getByRole('button', { name: /Voir la fiche/ })).toBeHidden();
		await expect(page.getByRole('button', { name: 'Carte', exact: true })).toHaveAttribute('aria-pressed', 'true');
	});
});
