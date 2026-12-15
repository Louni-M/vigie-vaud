import type { Page } from '@playwright/test';
import { arriver, expect, test } from './banc.js';

/*
 * L'onglet Météo de la fiche commune : la prévision du modèle à l'hôtel de ville, lue sur le faux Open-Meteo du banc
 * (`tests/faux-meteo.ts`), qui sert une réponse réelle relevée à Lausanne, avancée à l'heure du scénario. Météo n'a
 * qu'un onglet : ni ligne au sommaire, ni dessin sur la carte.
 */

/** Le texte de l'attribution de la carte, repliée ou non : les sources de ce qu'elle dessine. */
const attribution = (page: Page) => page.locator('#carte .maplibregl-ctrl-attrib-inner');

test('l’onglet Météo dit que la prévision vaut pour l’hôtel de ville et à quelle altitude, puis heure par heure', async ({
	page,
	reseau
}) => {
	await arriver(page, '/commune/leysin?onglet=meteo');
	const onglet = page.locator('#panneau-meteo');
	// L'altitude est celle de la réponse : l'échantillon du faux service a été relevé à Lausanne.
	await expect(onglet.getByText('Prévision du modèle pour l’hôtel de ville, vers 505 m d’altitude.')).toBeVisible();
	await expect(onglet.getByText(/pas une mesure/)).toBeVisible();
	await expect(onglet.getByRole('heading', { name: 'Maintenant' })).toBeVisible();
	await expect(onglet.getByRole('heading', { name: 'Prochaines heures' })).toBeVisible();
	const heures = onglet.getByRole('list', { name: 'Prochaines heures' }).getByRole('listitem');
	await expect(heures).toHaveCount(24);
	// Chaque heure donne sa température, son ciel en mot, ses précipitations, le vent et ses rafales.
	await expect(heures.first()).toHaveText(/^(demain\s*)?\d+\s*h\s*[-−]?\d+\s*°C\s*[a-zéè ]+\s*précipitations [\d,]+\s*mm\s*vent \d+\s*km\/h, rafales \d+\s*km\/h$/);
	// Aucune ligne ne commence par une espace, et « demain » est séparé de l'heure qui le suit.
	for (const texte of await heures.allTextContents()) expect(texte).toMatch(/^(demain\s)?\d/);
	// La prévision est demandée à la position de l'hôtel de ville de Leysin.
	const demande = new URL(reseau.meteo.previsions[0]).searchParams;
	expect([demande.get('latitude'), demande.get('longitude')]).toEqual(['46.33985', '7.00816']);
	// Le badge de l'onglet donne l'heure du calcul du modèle et sa source. Le faux service place le calcul 2 h avant
	// l'heure courante : entre 0 h et 2 h, il date de la veille (« d’hier, 22 h »).
	await expect(page.getByText(/prévision du calcul (de|d’hier,) /).first()).toBeVisible();
	// Les avertissements officiels n'y sont pas : un lien mène à la page des dangers de MétéoSuisse.
	await expect(onglet.getByText(/avertissements officiels de MétéoSuisse ne figurent pas/)).toBeVisible();
	await expect(onglet.getByRole('link', { name: /dangers météorologiques/ })).toHaveAttribute(
		'href',
		'https://www.meteosuisse.admin.ch/meteo/dangers.html'
	);
});

test('pour une commune dont l’hôtel de ville a une position approximative, la prévision le dit', async ({ page }) => {
	await arriver(page, '/commune/provence?onglet=meteo');
	await expect(
		page.locator('#panneau-meteo').getByText('Prévision du modèle pour un point approximatif de la commune, vers 505 m d’altitude.')
	).toBeVisible();
});

test('Open-Meteo injoignable : l’onglet le dit et propose « Réessayer », qui affiche la prévision une fois le service rétabli', async ({
	page,
	reseau
}) => {
	reseau.meteo.panne = true;
	await arriver(page, '/commune/morges?onglet=meteo');
	const onglet = page.locator('#panneau-meteo');
	await expect(onglet.getByRole('alert')).toContainText('La prévision n’a pas pu être lue');
	await expect(onglet.getByRole('heading', { name: 'Maintenant' })).toHaveCount(0);
	await expect(page.getByRole('tab')).toHaveCount(6);

	reseau.meteo.panne = false;
	await onglet.getByRole('button', { name: 'Réessayer' }).click();
	await expect(onglet.getByRole('heading', { name: 'Maintenant' })).toBeVisible();
	await expect(onglet.getByRole('alert')).toHaveCount(0);

	// Les autres onglets ne changent pas.
	await page.getByRole('tab', { name: 'Trains' }).click();
	await expect(page.locator('#panneau-trains').getByRole('heading', { name: /gare/ })).toBeVisible();
});

test('la fiche ouverte sur Météo par l’adresse lit Open-Meteo une fois ; sur un autre onglet, jamais', async ({ page, reseau }) => {
	await arriver(page, '/commune/morges');
	await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();
	// L'onglet Météo lirait dès son montage : la fiche montée sur un autre onglet n'a rien lu.
	await expect(page.locator('#panneau-permis')).toBeVisible();
	expect(reseau.meteo.requetes).toEqual([]);

	await arriver(page, '/commune/morges?onglet=meteo');
	await expect(page.getByRole('tab', { name: 'Météo', selected: true })).toBeVisible();
	await expect(page.locator('#panneau-meteo').getByRole('heading', { name: 'Maintenant' })).toBeVisible();
	expect(reseau.meteo.previsions).toHaveLength(1);
});

test('l’onglet Météo ouvert, la carte ne cite que le fond, les hôtels de ville et le Grand Conseil', async ({ page }) => {
	// Aucune couche n'est dessinée en plus des hôtels de ville et du Grand Conseil : ni Open-Meteo, dont la carte ne
	// dessine rien, ni le canton. Le grisage, qui suit la même couche dessinée, est vérifié par la Couverture
	// (`couverture.test.ts`) : la source de Météo n'en a pas, et aucune commune n'est grisée.
	await arriver(page, '/commune/morges?onglet=meteo');
	await expect(page.locator('#panneau-meteo').getByRole('heading', { name: 'Maintenant' })).toBeVisible();
	await expect(attribution(page)).toContainText('swisstopo');
	await expect(attribution(page)).not.toContainText('Open-Meteo');
	await expect(attribution(page)).not.toContainText('Géodonnées État de Vaud');
});

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('Routes ouverte à gauche, le choix de l’onglet Météo ramène le panneau au sommaire, sans sujet sur la carte', async ({ page }) => {
		await arriver(page, '/commune/morges?volet=routes');
		await expect(page.getByRole('tab', { name: /^Routes/, selected: true })).toBeVisible();
		await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
		await expect(attribution(page)).toContainText('DGMR');

		await page.getByRole('tab', { name: 'Météo' }).click();

		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		await expect(sommaire).toBeVisible();
		await expect(page).toHaveURL(/[?&]onglet=meteo/);
		await expect(page).not.toHaveURL(/volet=routes/);
		await expect(sommaire.getByText('Sur la carte')).toHaveCount(0);
		await expect(sommaire.getByRole('link', { name: /^Météo/ })).toHaveCount(0);
		// La carte ne dessine plus les restrictions de circulation : leur source n'y est plus citée.
		await expect(attribution(page)).not.toContainText('DGMR');
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('l’aperçu de la fiche, sur la carte, nomme l’onglet Météo', async ({ page }) => {
		await arriver(page, '/commune/lausanne?onglet=meteo');
		await expect(page.locator('#panneau-meteo').getByRole('heading', { name: 'Maintenant' })).toBeVisible();
		await page.getByRole('button', { name: 'Carte', exact: true }).click();
		await expect(page.getByRole('button', { name: /^Lausanne · Météo · Voir la fiche/ })).toBeVisible();
	});
});
