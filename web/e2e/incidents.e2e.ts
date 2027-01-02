import { INCIDENTS, fichierIncidents } from '../tests/faux-incidents.js';
import { arriver, centreDeLaCarte, expect, test } from './banc.js';

/*
 * La couche Incidents : le faux dépôt de données sert `incidents.json` (`tests/faux-incidents.ts`) : deux communiqués à
 * Payerne (dont un de la semaine), un à Lausanne, un qui ne nomme aucune commune, et un de plus de 90 jours, qui ne
 * doit jamais s'afficher.
 */

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('la rubrique compte les Incidents de la fenêtre, puis liste ceux des communes et ceux sans commune', async ({ page }) => {
		await arriver(page, '/');
		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		await expect(sommaire.getByRole('link', { name: /^Incidents.*4\s*communiqués/s })).toBeVisible();
		await sommaire.getByRole('link', { name: /^Incidents/ }).click();

		const volet = page.getByRole('region', { name: 'Incidents' });
		await expect(volet.getByText(/communiqués, pour tout le canton, ces 90\s*derniers jours/)).toBeVisible();
		// Ce qui n'est pas repris est compté, jamais tu.
		await expect(volet.getByText(/Sur les 6\s*derniers communiqués du flux, 1\s*n’est pas repris/)).toBeVisible();
		// Et dès la ligne sous le nombre, avec un lien vers ce qui l'explique.
		await expect(volet.getByRole('link', { name: /1\s*non repris/ })).toHaveAttribute('href', /a-propos#incidents/);
		// Sous le doigt du téléphone, les liens de cette ligne font 44 px de haut.
		if (test.info().project.name === 'telephone') {
			for (const lien of [volet.getByRole('link', { name: /sans commune/ }), volet.getByRole('link', { name: /non repris/ })])
				expect((await lien.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
		}
		// Aucun « · » ne finit une ligne : chacun est en tête de l'élément qu'il annonce, qui ne se coupe pas.
		const separateurs = await volet.locator('p.repartition').evaluate((p) =>
			[...p.querySelectorAll('.suite')].map((e) => [(e.textContent ?? '').trim().startsWith('·'), getComputedStyle(e).whiteSpace])
		);
		expect(separateurs).toEqual([
			[true, 'nowrap'],
			[true, 'nowrap']
		]);
		expect(await volet.locator('p.repartition').evaluate((p) => [...p.childNodes].some((n) => n.nodeType === 3 && n.textContent?.includes('·')))).toBe(false);
		// Une espace avant chaque « · », comme entre deux mots.
		await expect(volet.locator('p.repartition')).toHaveText(/une commune ·\s\d+\s*sans commune\s*↓ ·\s1\s*non repris/);
		await expect(volet.getByRole('link', { name: /Accident de la circulation à Payerne/ })).toBeVisible();
		await expect(volet.getByRole('heading', { name: /Sans commune nommée/ })).toBeVisible();
		const canton = volet.getByRole('link', { name: /Escroqueries : plusieurs interpellations/ });
		await expect(canton).toHaveAttribute('href', 'https://www.vd.ch/actualites/actualite/news/90002-exemple');
		await expect(volet.getByText('Communiqué trop ancien à Aigle')).toHaveCount(0);
		// Rien ne dit « en direct » : les communiqués sont publiés après coup.
		await expect(volet.getByText(/après coup/).first()).toBeVisible();
		await expect(volet.getByText(/en direct/i)).toHaveCount(1); // « rien n’y est en direct »
	});

	test('un Incident ouvert s’affiche dans la fiche de sa commune, avec le lien vers vd.ch', async ({ page }) => {
		await arriver(page, '/?volet=incidents');
		await page.getByRole('region', { name: 'Incidents' }).getByRole('link', { name: /Accident de la circulation à Payerne/ }).click();

		await expect(page).toHaveURL(/\/commune\/payerne\?.*i=news-90003/);
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		const fiche = page.locator('#panneau-incidents');
		await expect(fiche.getByRole('heading', { name: 'Accident de la circulation à Payerne' })).toBeVisible();
		await expect(fiche.getByText(/^Publié le/)).toBeVisible();
		await expect(fiche.getByRole('link', { name: /Lire le communiqué sur vd\.ch/ })).toHaveAttribute(
			'href',
			'https://www.vd.ch/actualites/actualite/news/90003-exemple'
		);
	});

	test('l’onglet Incidents d’une commune liste ses communiqués, ou dit qu’aucun ne la nomme', async ({ page }) => {
		await arriver(page, '/commune/payerne?onglet=incidents');
		const onglet = page.locator('#panneau-incidents');
		await expect(onglet.getByRole('heading', { name: /2\s*communiqués ces 90\s*derniers jours/ })).toBeVisible();
		await expect(onglet.getByRole('link', { name: /Cambriolage dans un commerce à Payerne/ })).toBeVisible();

		await arriver(page, '/commune/aigle?onglet=incidents');
		await expect(page.getByText(/Aucun communiqué de la police ne nomme Aigle ces 90\s*derniers jours\./)).toBeVisible();
	});

	test('un clic sur la marque de Payerne ouvre l’onglet Incidents de sa fiche', { tag: '@bureau' }, async ({ page }) => {
		await arriver(page, '/?volet=incidents&vue=46.82146,6.93960,11.00');
		await expect(async () => {
			await page.mouse.click(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/\/commune\/payerne/, { timeout: 1000 });
		}).toPass();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		await expect(page.locator('#panneau-incidents').getByRole('heading', { name: /2\s*communiqués/ })).toBeVisible();
	});

	// Six onglets : en police large (DejaVu Sans, la police système de la CI sous Linux, ou Verdana), leurs noms dépassent
	// la largeur de la fiche d'une quarantaine de pixels, et la barre défile de côté. L'onglet choisi y est en vue, et
	// chaque nom s'y lit en entier, au besoin en la faisant défiler.
	for (const police of [
		{ nom: 'système', css: '' },
		{ nom: 'large', css: `:root { --font-display: 'DejaVu Sans', Verdana, sans-serif !important; }` }
	])
		for (const largeur of [1024, 1280, 1920])
			test(`à ${largeur} px, en police ${police.nom}, l’onglet choisi d’une fiche commune est dans la barre, et chaque nom en entier`, async ({
				page
			}) => {
				await page.setViewportSize({ width: largeur, height: 800 });
				// La police est posée avant que la page ne place la barre sur l'onglet choisi, comme une police du système.
				if (police.css)
					await page.addInitScript((css) => {
						document.addEventListener('DOMContentLoaded', () => {
							const style = document.createElement('style');
							style.textContent = css;
							document.head.append(style);
						});
					}, police.css);
				await arriver(page, '/commune/lausanne?onglet=incidents');
				const barre = page.getByRole('tablist', { name: 'Sujets de la fiche' });
				const dans = async (nom: string) => {
					const b = (await barre.boundingBox())!;
					const o = (await page.getByRole('tab', { name: nom }).boundingBox())!;
					expect(o.x, nom).toBeGreaterThanOrEqual(b.x - 0.5);
					expect(o.x + o.width, nom).toBeLessThanOrEqual(b.x + b.width + 0.5);
				};
				await expect(page.getByRole('tab', { name: 'Incidents', selected: true })).toBeVisible();
				await dans('Incidents');
				for (const nom of ['Permis de construire', 'Conseils communaux', 'Routes', 'Trains', 'Météo', 'Incidents']) {
					const onglet = page.getByRole('tab', { name: nom });
					await onglet.scrollIntoViewIfNeeded();
					await dans(nom);
					// Le nom n'est pas coupé : l'onglet garde la largeur de son plus long mot.
					expect(await onglet.evaluate((o) => o.scrollWidth <= o.clientWidth), nom).toBe(true);
				}
			});

	test('un clic sur la marque d’une commune nommée par un seul communiqué ouvre ce communiqué', async ({ page }) => {
		await arriver(page, '/?volet=incidents&vue=46.52179,6.63293,11.00');
		await expect(async () => {
			await page.mouse.click(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/[?&]i=news-90000/, { timeout: 1000 });
		}).toPass();
	});

	test('sans incidents.json (cron jamais passé), la couche le dit et les autres couches restent', async ({ page, reseau }) => {
		reseau.depot.poser('incidents.json', undefined);
		await arriver(page, '/?volet=incidents');
		await expect(page.getByText(/n’ont pas encore été importés/)).toBeVisible();

		await arriver(page, '/');
		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		// Avant le premier import, « aucun incident pour tout le canton » serait faux : le nombre est indisponible.
		await expect(sommaire.getByRole('link', { name: /^Incidents.*Nombre indisponible/s })).toBeVisible();
		await expect(sommaire.getByRole('link', { name: /^Trains.*gares?/s })).toBeVisible();
	});

	test('sans aucun communiqué dans les 90 jours, la rubrique le dit, sans liste ni marque', async ({ page, reseau }) => {
		reseau.depot.poser('incidents.json', fichierIncidents([]));
		await arriver(page, '/?volet=incidents');
		const volet = page.getByRole('region', { name: 'Incidents' });
		await expect(volet.getByText('Aucun communiqué de la police ces 90 derniers jours.')).toBeVisible();
		// Dit une fois : sans la ligne du nombre « Aucun communiqué, pour tout le canton » au-dessus.
		await expect(volet.getByText(/pour tout le canton/)).toHaveCount(0);
		await expect(volet.getByRole('link', { name: /Payerne/ })).toHaveCount(0);
	});

	test('un seul communiqué qui nomme une commune : « 1 nomme une commune », au singulier', async ({ page, reseau }) => {
		reseau.depot.poser('incidents.json', fichierIncidents(INCIDENTS.slice(0, 2)));
		await arriver(page, '/?volet=incidents');
		const volet = page.getByRole('region', { name: 'Incidents' });
		await expect(volet.getByText(/^1\s*nomme une commune/)).toBeVisible();
	});

	test('un incidents.json injoignable le dit, avec « Réessayer », qui le rétablit', async ({ page, reseau }) => {
		reseau.depot.panne(503);
		await arriver(page, '/?volet=incidents');
		const volet = page.getByRole('region', { name: 'Incidents' });
		await expect(volet.getByText(/n’ont pas pu être chargés/)).toBeVisible();

		reseau.depot.panne(null);
		// La carte, montée quand son fond est prêt, peut relire le fichier d'elle-même avant le clic : le bouton
		// n'est alors plus là, ou disparaît entre les deux lignes ci-dessous : le clic ne l'attend donc qu'un instant. Le
		// rétablissement par « Réessayer » seul est vérifié par donnees.test.ts.
		const reessayer = volet.getByRole('button', { name: 'Réessayer' });
		await expect(async () => {
			if (await reessayer.isVisible()) await reessayer.click({ timeout: 1000 });
			await expect(volet.getByRole('link', { name: /Accident de la circulation à Payerne/ })).toBeVisible({ timeout: 1000 });
		}).toPass();
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('un tap sur la marque de Payerne donne son dernier communiqué et combien la nomment', async ({ page }) => {
		await arriver(page, '/?volet=incidents&affichage=carte&vue=46.82146,6.93960,11.00');
		await expect(async () => {
			await page.mouse.click(...(await centreDeLaCarte(page)));
			await expect(page).toHaveURL(/[?&]i=news-90003/, { timeout: 1000 });
		}).toPass();
		const apercu = page.getByRole('button', { name: /Accident de la circulation à Payerne/ });
		await expect(apercu).toContainText(/publié après coup/);
		await expect(apercu).toContainText(/Lieu exact\s*: dans le communiqué/);
		await expect(page.getByRole('link', { name: /Lire sur vd\.ch/ })).toHaveAttribute('href', /vd\.ch/);
		// Les autres communiqués de Payerne sont à un tap : la liste de son onglet Incidents.
		await page.getByRole('button', { name: /Les 2\s*communiqués de Payerne/ }).click();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		await expect(page.locator('#panneau-incidents').getByRole('heading', { name: /2\s*communiqués/ })).toBeVisible();
	});

	test('un tap à 20 px du centre d’une marque l’ouvre encore, pas l’hôtel de ville voisin', async ({ page }) => {
		await arriver(page, '/?volet=incidents&affichage=carte&vue=46.82146,6.93960,11.00');
		const [x, y] = await centreDeLaCarte(page);
		await expect(async () => {
			await page.touchscreen.tap(x + 20, y);
			await expect(page).toHaveURL(/[?&]i=news-90003/, { timeout: 1000 });
		}).toPass();
	});

	test('la carte dit ce qu’elle montre : le nom, le nombre, publiés après coup, la teinte des marques', async ({ page }) => {
		await arriver(page, '/?volet=incidents&affichage=carte');
		const bandeau = page.getByRole('region', { name: 'Sur la carte' });
		await expect(bandeau).toContainText('Incidents');
		await expect(bandeau).toContainText(/\d+\s*communiqués, pour tout le canton/);
		await expect(bandeau).toContainText('publiés après coup');
		await expect(bandeau.getByRole('list', { name: 'Teinte des marques' }).getByRole('listitem')).toHaveCount(3);
	});

	test('dans la vue Sujets, le bandeau ne couvre pas la tête du volet : « Tous les sujets » prend le doigt', async ({ page }) => {
		await arriver(page, '/?volet=incidents');
		await expect(page.getByRole('region', { name: 'Sur la carte' })).toHaveCount(0);
		const retour = await page.getByText('Tous les sujets').boundingBox();
		await page.touchscreen.tap(retour!.x + retour!.width / 2, retour!.y + retour!.height / 2);
		await expect(page).not.toHaveURL(/volet=incidents/);
	});

	test('l’onglet choisi d’une fiche commune reste en vue dans la barre qui défile', async ({ page }) => {
		await arriver(page, '/commune/lausanne?onglet=incidents&affichage=fiche');
		const barre = await page.getByRole('tablist', { name: 'Sujets de la fiche' }).boundingBox();
		const onglet = await page.getByRole('tab', { name: 'Incidents' }).boundingBox();
		expect(onglet!.x).toBeGreaterThanOrEqual(barre!.x - 0.5);
		expect(onglet!.x + onglet!.width).toBeLessThanOrEqual(barre!.x + barre!.width + 0.5);
	});

	test('sans incidents.json, ou injoignable, le bandeau de la carte le dit', async ({ page, reseau }) => {
		reseau.depot.poser('incidents.json', undefined);
		await arriver(page, '/?volet=incidents&affichage=carte');
		await expect(page.getByRole('region', { name: 'Sur la carte' })).toContainText('Nombre indisponible');
		// Sans marques, pas de clé des teintes.
		await expect(page.getByRole('list', { name: 'Teinte des marques' })).toHaveCount(0);
		reseau.depot.panne(503);
		await arriver(page, '/?volet=incidents&affichage=carte');
		await expect(page.getByRole('region', { name: 'Sur la carte' })).toContainText('Nombre indisponible');
	});

	test('un Incident ouvert montre son titre dans l’aperçu, puis sa fiche', async ({ page }) => {
		await arriver(page, '/commune/payerne?i=news-90003&affichage=carte');
		const apercu = page.getByRole('button', { name: /Accident de la circulation à Payerne/ });
		await expect(apercu).toBeVisible();
		await apercu.click();
		await expect(page.locator('#panneau-incidents').getByRole('link', { name: /Lire le communiqué sur vd\.ch/ })).toBeVisible();
	});
});
