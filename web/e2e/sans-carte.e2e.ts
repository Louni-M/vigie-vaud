import { anneeDe } from '../src/lib/dates.js';
import { entite } from '../tests/faux-canton.js';
import { arriver, expect, test } from './banc.js';

/*
 * Quand la carte ne peut pas s'afficher (fond de swisstopo injoignable, navigateur sans WebGL), la page le dit, et les
 * rubriques restent consultables : leurs nombres et leurs listes portent sur tout le canton.
 */

const ECHEC = /^La carte n’a pas pu s’afficher\./;

test.describe('sur bureau', { tag: '@bureau' }, () => {
	test('fond de carte injoignable : la page le dit, compte tout de même, et « Réessayer » rétablit la carte', async ({
		page
	}) => {
		let panne = true;
		await page.route('https://vectortiles.geo.admin.ch/**', (r) => (panne ? r.abort() : r.fallback()));
		await arriver(page, '/?vue=46.50800,6.65800,15.00');
		await expect(page.getByText(ECHEC)).toBeVisible();
		await expect(page.locator('.sommaire .attente')).toHaveCount(0);
		await expect(page.locator('[data-rubrique=permis]')).toContainText(/3\s*dossiers en cours/);
		// La vue du lien reste dans l'adresse.
		await expect(page).toHaveURL('/?vue=46.50800,6.65800,15.00');

		// Un nouvel échec le redit.
		await page.getByRole('button', { name: 'Réessayer' }).click();
		await expect(page.getByText(ECHEC)).toBeVisible();

		panne = false;
		await page.getByRole('button', { name: 'Réessayer' }).click();
		await expect(page.locator('#carte .maplibregl-ctrl-attrib')).toBeAttached();
		await expect(page.getByText(ECHEC)).toHaveCount(0);
		await expect(page).toHaveURL('/?vue=46.50800,6.65800,15.00');
	});

	test('sans fond de carte, le volet Permis charge aussi les dossiers de l’historique', async ({ page, reseau }) => {
		const annee = anneeDe(new Date()) - 1;
		const periode = `Du 01.02.${annee} au 03.03.${annee}`;
		reseau.dossiers.push(entite(250004, { ETAT: 'Permis délivré', DATE_ENQUETE: periode, DESCRIPTION: 'Villa témoin' }, [6.658, 46.508]));
		await page.route('https://vectortiles.geo.admin.ch/**', (r) => r.abort());
		await arriver(page, `/?volet=permis&historique=1&depuis=${annee}`);
		await expect(page.getByText(ECHEC)).toBeVisible();
		const volet = page.locator('#volet-permis');
		await expect(volet.locator('li[data-id="250004"]')).toContainText('Villa témoin');
		await expect(volet).toContainText(/4\s*dossiers dans la zone/);
	});

	test('sans WebGL : la page le dit, et les rubriques comptent et s’ouvrent', async ({ page }) => {
		await page.addInitScript(() => {
			const lire = HTMLCanvasElement.prototype.getContext;
			HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, nom: string, options?: unknown) {
				return nom.startsWith('webgl') ? null : Reflect.apply(lire, this, [nom, options]);
			} as typeof lire;
		});
		await page.goto('/');
		await expect(page.getByText(ECHEC)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0);
		await expect(page.locator('.sommaire .attente')).toHaveCount(0);
		await page.locator('[data-rubrique=trains]').click();
		await expect(page.getByRole('region', { name: 'Trains' })).toContainText('258');
	});

	test('une vue hors du globe dans l’adresse est ignorée : la carte montre le canton', async ({ page }) => {
		await arriver(page, '/?vue=91,6,12');
		await expect(page.locator('#carte .maplibregl-ctrl-attrib')).toBeAttached();
		await expect(page).toHaveURL('/');
		await expect(page.locator('[data-rubrique=permis]')).toContainText(/3\s*dossiers en cours/);
	});
});
