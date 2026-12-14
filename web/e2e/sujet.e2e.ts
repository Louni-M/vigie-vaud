import { arriver, expect, test } from './banc.js';

/*
 * Le sujet à l'écran (ADR 0018, amendement de décembre 2026) : le dernier sujet choisi l'emporte. Une rubrique choisie
 * à gauche fait passer la fiche commune sur son onglet et ferme l'élément d'une autre couche ; un onglet choisi à
 * droite fait suivre la rubrique ouverte ; une rubrique ferme la fiche du Grand Conseil. Le précédent défait chacun.
 * La carte dessine la couche de l'onglet montré : au sommaire, sa ligne porte « Sur la carte ».
 */

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('un dossier ouvert, puis la rubrique Incidents : la fiche passe sur Incidents, le précédent rouvre le dossier', async ({ page }) => {
		await arriver(page, '/commune/pully?d=260101&volet=sommaire');
		await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toBeVisible();

		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		await sommaire.getByRole('link', { name: /^Incidents/ }).click();

		await expect(page.getByRole('region', { name: 'Incidents' })).toBeVisible();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		await expect(page).toHaveURL(/\/commune\/pully\?.*volet=incidents/);
		await expect(page).not.toHaveURL(/[?&]d=260101/);
		// La carte a quitté le zoom du dossier : l'adresse ne porte plus sa vue.
		await expect(page).not.toHaveURL(/vue=/);

		// Revenu au sommaire, la ligne de la rubrique dessinée le dit.
		await page.getByRole('region', { name: 'Incidents' }).getByRole('link', { name: /Tous les sujets/ }).click();
		const ligne = sommaire.getByRole('link', { name: /^Incidents/ });
		await expect(ligne.getByText('Sur la carte')).toBeVisible();
		await expect(sommaire.getByText('Sur la carte')).toHaveCount(1);

		await page.goBack();
		await expect(page.getByRole('region', { name: 'Incidents' })).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL(/[?&]d=260101/);
		await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toBeVisible();

		// Le suivant ramène la rubrique, sur son onglet, sans le dossier.
		await page.goForward();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		await expect(page).not.toHaveURL(/[?&]d=260101/);

		// Puis Routes : la fiche suit encore, et la carte dessine Routes.
		await page.getByRole('region', { name: 'Incidents' }).getByRole('link', { name: /Tous les sujets/ }).click();
		await sommaire.getByRole('link', { name: /^Routes/ }).click();
		await expect(page.getByRole('tab', { name: /^Routes/, selected: true })).toBeVisible();
		await page.getByRole('region', { name: 'Routes' }).getByRole('link', { name: /Tous les sujets/ }).click();
		await expect(sommaire.getByRole('link', { name: /^Routes/ }).getByText('Sur la carte')).toBeVisible();
	});

	test('une adresse qui met deux sujets à l’écran ouvre la rubrique du sujet de la fiche', async ({ page }) => {
		await arriver(page, '/commune/pully?d=260101&volet=incidents');
		await expect(page.getByRole('region', { name: 'Permis de construire' })).toBeVisible();
		// L'adresse réécrite n'a plus de rubrique à part : sans `volet=`, un élément ouvre la sienne.
		await expect(page).not.toHaveURL(/volet=incidents/);
		await arriver(page, '/grand-conseil?volet=routes');
		await expect(page.getByRole('region', { name: 'Ce que montre Vigie Vaud' })).toBeVisible();
	});

	test('un dossier ouvert, le sommaire à gauche, puis l’onglet Incidents : la carte quitte le dossier, le précédent le rouvre', async ({ page }) => {
		await arriver(page, '/commune/pully?d=260101&volet=sommaire');
		await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toBeVisible();
		await page.getByRole('tab', { name: /^Incidents/ }).click();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();
		await expect(page).not.toHaveURL(/[?&]d=260101/);
		await expect(page).not.toHaveURL(/vue=/);
		await expect(
			page.getByRole('region', { name: 'Ce que montre Vigie Vaud' }).getByRole('link', { name: /^Incidents/ }).getByText('Sur la carte')
		).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL(/[?&]d=260101/);
		await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();
	});

	test('chaque rubrique choisie à gauche fait passer la fiche commune sur son onglet', async ({ page }) => {
		await arriver(page, '/commune/pully?volet=sommaire');
		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		for (const nom of ['Routes', 'Trains', 'Conseils communaux', 'Permis de construire']) {
			const debut = new RegExp(`^${nom}`);
			await sommaire.getByRole('link', { name: debut }).click();
			await expect(page.getByRole('tab', { name: debut, selected: true })).toBeVisible();
			// La feuille de la rubrique ouverte : celle qu'on quitte peut encore glisser.
			await page.getByRole('region', { name: nom }).getByRole('link', { name: /Tous les sujets/ }).click();
			await expect(sommaire.getByRole('link', { name: debut }).getByText('Sur la carte')).toBeVisible();
		}
	});

	test('un onglet choisi à droite fait suivre la rubrique ouverte, dans une entrée que le précédent défait', async ({ page }) => {
		await arriver(page, '/commune/pully?volet=routes');
		// Une fiche ouverte avec une rubrique : elle s'ouvre sur son sujet.
		await expect(page.getByRole('tab', { name: /^Routes/, selected: true })).toBeVisible();

		await page.getByRole('tab', { name: /^Trains/ }).click();
		await expect(page.getByRole('region', { name: 'Trains' })).toBeVisible();
		await expect(page).toHaveURL(/volet=trains/);

		await page.goBack();
		await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
		await expect(page.getByRole('tab', { name: /^Routes/, selected: true })).toBeVisible();
	});

	test('une rubrique choisie ferme la fiche du Grand Conseil ; le sommaire la laisse ouverte', async ({ page }) => {
		await arriver(page, '/grand-conseil');
		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		await expect(sommaire.getByRole('link', { name: /^Grand Conseil/ })).toHaveAttribute('aria-current', 'page');

		await sommaire.getByRole('link', { name: /^Routes/ }).click();
		await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
		await expect(page).toHaveURL(/^[^?]*\/\?volet=routes$/);

		await page.goBack();
		await expect(page).toHaveURL(/\/grand-conseil/);
	});

	test('la fiche du Grand Conseil ouverte, sa ligne du sommaire porte « Sur la carte »', async ({ page }) => {
		await arriver(page, '/grand-conseil');
		const sommaire = page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
		await expect(sommaire.getByRole('link', { name: /^Grand Conseil/ }).getByText('Sur la carte')).toBeVisible();
		await expect(sommaire.getByText('Sur la carte')).toHaveCount(1);
	});
});

test.describe('sur téléphone', { tag: '@telephone' }, () => {
	test('un dossier ouvert, puis la rubrique Incidents dans Sujets : le Détail est sur Incidents, le précédent rouvre le dossier', async ({ page }) => {
		await arriver(page, '/commune/pully?d=260101');
		await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();

		await page.getByRole('button', { name: 'Sujets', exact: true }).click();
		// Le dossier ouvert a ouvert sa rubrique : on remonte au sommaire.
		await page.getByRole('region', { name: 'Permis de construire' }).getByRole('link', { name: /Tous les sujets/ }).click();
		await page.getByRole('region', { name: 'Ce que montre Vigie Vaud' }).getByRole('link', { name: /^Incidents/ }).click();
		await expect(page.getByRole('region', { name: 'Incidents' })).toBeVisible();
		await expect(page).not.toHaveURL(/[?&]d=260101/);

		await page.getByRole('button', { name: 'Détail', exact: true }).click();
		await expect(page.getByRole('tab', { name: /^Incidents/, selected: true })).toBeVisible();

		await expect(async () => {
			await page.goBack();
			await expect(page).toHaveURL(/[?&]d=260101/, { timeout: 1000 });
		}).toPass();
		// L'entrée rouverte est celle où l'on avait passé à la vue Sujets : le dossier est dans le Détail.
		await page.getByRole('button', { name: 'Détail', exact: true }).click();
		await expect(page.getByRole('tab', { name: /^Permis/, selected: true })).toBeVisible();
	});
});
