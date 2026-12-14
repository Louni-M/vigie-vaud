import { arriver, centreDeLaCarte, expect, test } from './banc.js';

/*
 * La couche Trains : les Gares viennent du fichier préparé (`static/gares.json`), les départs du faux tableau du banc
 * (`tests/faux-departs.ts`) : un IR 15 dont l'heure prévue est passée d'une minute mais en retard de 3 min, un R 4 à
 * l'heure, un R 20 sans temps réel, et un train déjà parti. La carte part sur Lausanne.
 */

const LAUSANNE = '/?vue=46.51679,6.62909,15.00';

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('la rubrique liste les Gares de la zone sans lire aucun départ ; une Gare ouverte montre ses départs en direct', async ({
		page,
		reseau
	}) => {
		await arriver(page, LAUSANNE);
		await page.getByRole('link', { name: /^Trains/ }).click();
		const volet = page.getByRole('region', { name: 'Trains' });
		await expect(volet.getByText(/gares? dans la zone affichée/)).toBeVisible();
		expect(reseau.departs.requetes).toEqual([]);

		await volet.getByRole('link', { name: /^Lausanne CFF/ }).click();

		await expect(page).toHaveURL(/[?&]g=8501120/);
		const fiche = page.locator('#panneau-trains');
		await expect(fiche.getByText(/^En direct · consulté à/)).toBeVisible();
		// Le train en retard reste tant qu'il est attendu ; le train parti n'est plus là.
		await expect(fiche.getByText('Genève-Aéroport')).toBeVisible();
		await expect(fiche.getByText('+3 min')).toBeVisible();
		await expect(fiche.getByText('Grandson')).toBeHidden();
		// Un retard inconnu n'est jamais « à l'heure ».
		await expect(fiche.locator('li', { hasText: 'Echallens' }).getByText('sans temps réel')).toBeVisible();
		await expect(fiche.locator('li', { hasText: 'Vallorbe' }).getByText('à l’heure')).toBeVisible();
		expect(reseau.departs.requetes).toHaveLength(1);
		expect(new URL(reseau.departs.requetes[0]).searchParams.get('id')).toBe('8501120');
	});

	// Une apostrophe dans l'adresse (`?g=a'b`) : le navigateur l'écrit `%27`, le registre l'écrivait en clair, et les deux
	// ne s'accordaient jamais : la page se renavigait sans fin. Elle dit maintenant que la Gare est introuvable.
	test('une apostrophe dans le n° de Gare ne fait pas boucler la page', async ({ page, reseau }) => {
		let navigations = 0;
		page.on('framenavigated', (f) => {
			if (f === page.mainFrame()) navigations++;
		});
		await page.goto("/?g=a%27b");
		await expect(page.getByText('Aucune gare vaudoise sous ce numéro.')).toBeVisible();
		const apres = navigations;
		await page.waitForTimeout(500);
		expect(navigations - apres).toBe(0);
		expect(navigations).toBeLessThan(5);
		expect(reseau.departs.requetes).toEqual([]);
	});

	// Un clic sur la carte, au centre de la vue posée sur la Gare. Saint-Saphorin : la Gare est à 36 m de l'hôtel de
	// ville (environ 40 px au zoom 17), qui est dessiné au-dessus ; le clic sur la Gare ouvre la Gare (`g=`, dans la fiche
	// de sa commune), pas la seule fiche commune.
	for (const { nom, id, position } of [
		{ nom: 'Lausanne, seule', id: 8501120, position: '46.51679,6.62909' },
		{ nom: 'St-Saphorin, à côté de son hôtel de ville', id: 8501127, position: '46.47259,6.79703' }
	])
		test(`un clic sur la Gare de ${nom}, sur la carte, ouvre sa fiche`, async ({ page }) => {
			await arriver(page, `/?volet=trains&vue=${position},17.00`);
			// On recommence tant que les Gares ne sont pas dessinées.
			await expect(async () => {
				await page.mouse.click(...(await centreDeLaCarte(page)));
				await expect(page).toHaveURL(new RegExp(`[?&]g=${id}`), { timeout: 1000 });
			}).toPass();
		});

	// Au zoom du canton, le disque de l'hôtel de ville de Lausanne, dessiné au-dessus, couvre la Gare : la rubrique
	// Trains ouverte, la Gare l'emporte quand même sous le clic (le registre demande « la couche dessinée réclame-t-elle
	// ce point ? » aux deux).
	test('au zoom du canton, un clic sur la Gare de Lausanne ouvre la Gare, pas la commune', async ({ page }) => {
		await arriver(page, '/?volet=trains&vue=46.51679,6.62909,9.00');
		await expect(async () => {
			await page.mouse.click(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/[?&]g=8501120/, { timeout: 1000 });
		}).toPass();
		await expect(page.locator('#panneau-trains').getByText(/^En direct · consulté à/)).toBeVisible();
	});

	test('la rubrique Trains ouverte, un hôtel de ville loin de toute Gare ouvre sa commune, sur l’onglet Trains', async ({ page }) => {
		await arriver(page, '/?volet=trains&vue=46.72013,6.50745,11.00');
		await expect(async () => {
			await page.mouse.click(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/\/commune\/agiez/, { timeout: 1000 });
		}).toPass();
		await expect(page).not.toHaveURL(/[?&]g=/);
		await expect(page.getByRole('tab', { name: /^Trains/, selected: true })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Les plus proches' })).toBeVisible();
	});

	test('un tableau qui ne peut pas être lu le dit, avec « Réessayer », qui le rétablit', async ({ page, reseau }) => {
		reseau.departs.panne = true;
		await arriver(page, `${LAUSANNE}&g=8501120`);
		const fiche = page.locator('#panneau-trains');
		await expect(fiche.getByText(/Les départs n’ont pas pu être lus/)).toBeVisible();

		reseau.departs.panne = false;
		await fiche.getByRole('button', { name: 'Réessayer' }).click();
		await expect(fiche.getByText(/^En direct · consulté à/)).toBeVisible();
		// Le retour au direct est dit aux lecteurs d'écran, une fois.
		await expect(fiche.getByRole('status').filter({ hasText: 'Départs de nouveau en direct.' })).toBeAttached();
	});

	test('l’onglet Trains d’une commune liste ses Gares, ou dit qu’elle n’en a pas', async ({ page, reseau }) => {
		await arriver(page, '/commune/lausanne?onglet=trains');
		await expect(page.locator('#panneau-trains').getByRole('link', { name: /^Lausanne-Flon LEB/ })).toBeVisible();

		await arriver(page, '/commune/agiez?onglet=trains');
		await expect(page.getByText('Aucune gare sur le territoire d’Agiez.')).toBeVisible();
		// Pas d'impasse : les trois Gares les plus proches de son hôtel de ville.
		const voisines = page.locator('#panneau-trains').getByRole('heading', { name: 'Les plus proches' });
		await expect(voisines).toBeVisible();
		await expect(page.locator('#panneau-trains').getByRole('link')).toHaveCount(3);
		expect(reseau.departs.requetes).toEqual([]);
	});

	test('« Epesses » collé d’un coup dans la recherche, sur une fiche commune, trouve la Gare et l’ouvre', async ({
		page
	}) => {
		await arriver(page, '/commune/agiez');
		await page.getByRole('searchbox').fill('Epesses');
		const resultats = page.getByRole('list', { name: 'Résultats de recherche' });
		const gare = resultats.getByRole('button', { name: /Gare\s*Epesses/ });
		await expect(gare).toBeVisible();
		await gare.click();
		await expect(page).toHaveURL(/[?&]g=8501125/);
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('une Gare ouverte montre ses deux prochains départs dans l’aperçu, puis sa fiche', async ({ page }) => {
		await arriver(page, `${LAUSANNE}&g=8501120`);
		const apercu = page.getByRole('button', { name: /Gare Lausanne/ });
		await expect(apercu.getByText('Genève-Aéroport')).toBeVisible();
		await apercu.click();
		await expect(page.locator('#panneau-trains').getByText(/^En direct · consulté à/)).toBeVisible();
	});

	// Au doigt, au zoom du canton : Morges, dont l'hôtel de ville est à 400 m, et que le doigt ouvrait comme
	// Tolochenaz.
	test('au zoom du canton, toucher la Gare de Morges ouvre la Gare', async ({ page }) => {
		await arriver(page, '/?volet=trains&affichage=carte&vue=46.51110,6.49397,9.00');
		await expect(async () => {
			await page.touchscreen.tap(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/[?&]g=8501037/, { timeout: 1000 });
		}).toPass();
	});
});
