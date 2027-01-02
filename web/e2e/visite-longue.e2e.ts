import type { Page } from '@playwright/test';
import { entite, fauxCanton } from '../tests/faux-canton.js';
import { GENERE, seance } from '../tests/faux-conseils.js';
import { fauxDgmr, heureLocale, restriction } from '../tests/faux-dgmr.js';
import { INCIDENTS, fichierIncidents } from '../tests/faux-incidents.js';
import { COUCHE_PERMIS } from '../src/lib/couches/permis/champs.js';
import { arriver, expect, test } from './banc.js';

/*
 * Ce que la page montre quand la visite dure (minuit passe, l'état des sources vieillit, un Incident sort de sa
 * fenêtre), et quand une source répond mal sans tomber en panne. L'heure de la page est fixée ; le retour sur la page
 * (`focus`) la fait relire sans attendre le battement de l'horloge.
 */

async function ilEst(page: Page, iso: string) {
	await page.clock.setFixedTime(new Date(iso));
}
const revenir = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event('focus')));

/** Un seul dossier à Pully, dont l'enquête finit le 2 janvier 2027. */
async function enquetePresqueFinie(page: Page) {
	const canton = fauxCanton([entite(260101, { DATE_ENQUETE: 'Du 01.12.2026 au 02.01.2027' }, [6.658, 46.508])]);
	await page.route('**/WMSServer?**', async (r) => {
		if (new URL(r.request().url()).searchParams.get('LAYERS') !== COUCHE_PERMIS) return r.fallback();
		const reponse = await canton.fetch(r.request().url());
		await r.fulfill({ body: await reponse.text(), headers: { 'Access-Control-Allow-Origin': '*' } });
	});
}

test.describe('une visite qui dure', { tag: '@bureau' }, () => {
	test('l’échéance d’une enquête suit le jour quand minuit passe', async ({ page }) => {
		await enquetePresqueFinie(page);
		await ilEst(page, '2027-01-01T22:59:00Z');
		await arriver(page, '/commune/pully?d=260101');
		const fiche = page.locator('.colonne');
		await expect(fiche).toContainText('encore 1 jour');

		await ilEst(page, '2027-01-01T23:01:00Z');
		await revenir(page);
		await expect(fiche).toContainText('Dernier jour de l’enquête');
	});

	test('l’échéance d’une restriction suit le jour quand minuit passe', async ({ page }) => {
		const dgmr = fauxDgmr({
			enCours: [restriction(7, { DATE_DEBUT: heureLocale('2026-12-01'), DATE_FIN: heureLocale('2027-01-02T23:59') })]
		});
		await page.route('**/WMSServer?**', async (r) => {
			if (new URL(r.request().url()).searchParams.get('LAYERS') === COUCHE_PERMIS) return r.fallback();
			const reponse = await dgmr.fetch(r.request().url());
			await r.fulfill({ body: await reponse.text(), headers: { 'Access-Control-Allow-Origin': '*' } });
		});
		await ilEst(page, '2027-01-01T22:59:00Z');
		await arriver(page, '/?volet=routes');
		const volet = page.locator('#volet-routes');
		await expect(volet).toContainText('jusqu’à demain');

		await ilEst(page, '2027-01-01T23:01:00Z');
		await revenir(page);
		await expect(volet).toContainText('dernier jour');
	});

	test('un Incident sort de la liste quand ses 90 jours sont passés', async ({ page, reseau }) => {
		const date = new Date(Date.parse('2027-01-02T12:00:00Z') - 90 * 86_400_000).toISOString();
		reseau.depot.poser('incidents.json', fichierIncidents([{ ...INCIDENTS[0], date }]));
		await ilEst(page, '2027-01-02T11:00:00Z');
		await arriver(page, '/?volet=incidents');
		const volet = page.locator('#volet-incidents');
		await expect(volet).toContainText('Accident de la circulation');

		await ilEst(page, '2027-01-02T13:00:00Z');
		await revenir(page);
		await expect(volet).toContainText('Aucun communiqué');
	});

	test('un Incident ouvert reste lisible quand il sort de la fenêtre, jusqu’à sa fermeture', async ({ page, reseau }) => {
		const date = new Date(Date.parse('2027-01-02T12:00:00Z') - 90 * 86_400_000).toISOString();
		const ouvert = INCIDENTS.find((i) => i.communes.length)!;
		reseau.depot.poser('incidents.json', fichierIncidents([{ ...ouvert, date }]));
		await ilEst(page, '2027-01-02T11:00:00Z');
		await arriver(page, `/?volet=incidents&i=${ouvert.id}`);
		const lien = page.getByRole('link', { name: /Lire le communiqué sur vd\.ch/ });
		await expect(lien).toBeVisible();

		await ilEst(page, '2027-01-02T13:00:00Z');
		await revenir(page);
		// Une nouvelle arrivée, elle, ne le trouve plus : la fenêtre est bien passée.
		await expect(lien).toBeVisible();
	});

	test('les Incidents sont relus après un nouveau passage du cron, et le badge suit la liste', async ({ page, reseau }) => {
		const passage = (d: string) =>
			reseau.depot.poser('etat-sources.json', {
				version: 1,
				genere: d,
				sources: {
					'polcant-incidents': { etat: 'disponible', depuis: d, derniere_sonde: d, dernier_succes: d, echecs_consecutifs: 0, motif: null }
				}
			});
		const [a, b] = ['Premier communiqué', 'Second communiqué'].map((titre, n) => ({
			...INCIDENTS[n],
			titre,
			date: '2027-01-01T10:00:00Z'
		}));
		passage('2027-01-02T11:00:00Z');
		reseau.depot.poser('incidents.json', fichierIncidents([a]));
		await ilEst(page, '2027-01-02T11:10:00Z');
		await arriver(page, '/?volet=incidents');
		const volet = page.locator('#volet-incidents');
		await expect(volet).toContainText('Premier communiqué');
		await expect(page.getByText('mis à jour il y a 10 min · Police cantonale').first()).toBeVisible();

		passage('2027-01-02T11:40:00Z');
		reseau.depot.poser('incidents.json', fichierIncidents([b, a]));
		await ilEst(page, '2027-01-02T11:45:00Z');
		await revenir(page);
		await expect(volet).toContainText('Second communiqué');
		await expect(page.getByText('mis à jour il y a 5 min · Police cantonale').first()).toBeVisible();
	});

	test('la surveillance devient interrompue 8 h après le dernier passage, puis se rétablit dès qu’il y en a un nouveau', async ({
		page,
		reseau
	}) => {
		const passage = (d: string) =>
			reseau.depot.poser('etat-sources.json', {
				version: 1,
				genere: d,
				sources: {
					'camac-permis': { etat: 'disponible', depuis: d, derniere_sonde: d, dernier_succes: d, echecs_consecutifs: 0, motif: null }
				}
			});
		passage('2027-01-02T00:00:00Z');
		await ilEst(page, '2027-01-02T00:01:00Z');
		await page.goto('/couverture');
		const etat = page.locator('[aria-labelledby="source-camac-permis"] .etat');
		await expect(etat).toHaveText('disponible');

		await ilEst(page, '2027-01-02T09:00:00Z');
		await revenir(page);
		await expect(etat).toHaveText('surveillance interrompue');

		passage('2027-01-02T09:20:00Z');
		await ilEst(page, '2027-01-02T09:40:00Z');
		await revenir(page);
		await expect(etat).toHaveText('disponible');
	});
});

test.describe('un appareil réglé hors de Suisse', { tag: '@bureau' }, () => {
	test.use({ timezoneId: 'America/Los_Angeles' });
	test('l’échéance d’une enquête est celle de Lausanne', async ({ page }) => {
		await enquetePresqueFinie(page);
		await ilEst(page, '2027-01-01T23:30:00Z');
		await arriver(page, '/commune/pully?d=260101');
		await expect(page.locator('.colonne')).toContainText('Dernier jour de l’enquête');
	});
});

test('une commune sans aucun dossier rendu est un échec, avec « Réessayer », pas une attente sans fin', { tag: '@bureau' }, async ({ page }) => {
	// Le faux canton du banc n'a que les trois dossiers de Pully ; la nouvelle tentative part au bout de 5 s.
	await arriver(page, '/commune/nyon');
	const fiche = page.locator('#panneau-permis');
	await expect(fiche.getByRole('alert')).toContainText('Les permis n’ont pas pu être chargés', { timeout: 20_000 });
	await expect(fiche.getByRole('button', { name: 'Réessayer' })).toBeVisible();
	await expect(fiche.locator('.chiffres')).toHaveAttribute('aria-busy', 'false');
});

test('le seul communiqué du flux, non repris, se dit au singulier', { tag: '@bureau' }, async ({ page, reseau }) => {
	reseau.depot.poser('incidents.json', { ...fichierIncidents([]), lus: 1, non_repris: 1 });
	await arriver(page, '/?volet=incidents');
	await expect(page.locator('#volet-incidents')).toContainText('Le dernier communiqué du flux n’est pas repris.');
});

test('une ligne nulle du service ne cache pas les autres départs', { tag: '@bureau' }, async ({ page }) => {
	const departure = new Date(Date.now() + 3_600_000).toISOString();
	const valide = { stop: { departure, delay: 0, platform: '3' }, category: 'IR', number: '15', to: 'Genève' };
	await page.route('https://transport.opendata.ch/**', (r) =>
		r.fulfill({ json: { stationboard: [null, valide] }, headers: { 'Access-Control-Allow-Origin': '*' } })
	);
	await arriver(page, '/commune/lausanne?g=8501120');
	await expect(page.locator('.tableau li').first()).toContainText('Genève');
});

test('une Séance passée est un lien, qu’un clic simple ouvre sur place', { tag: '@bureau' }, async ({ page, reseau }) => {
	reseau.depot.poser('conseils/5586/seances/2026-10-06.json', seance({ nom: 'Séance fictive de Lausanne' }));
	reseau.depot.poser('conseils/5586/seances.json', {
		version: 1,
		genere: GENERE,
		conseil: '5586',
		seances: [{ cle: '5586/2026-10-06', date: '2026-10-06', points: 2, documents: [] }]
	});
	await arriver(page, '/commune/lausanne?onglet=conseils');
	const lien = page
		.getByRole('region', { name: 'Séances passées' })
		.getByRole('link', { name: /Séance du mardi 6 octobre 2026/ });
	await expect(lien).toHaveAttribute('href', /c=5586(\/|%2F)2026-10-06/);
	await lien.click();
	await expect(page).toHaveURL((u) => u.searchParams.get('c') === '5586/2026-10-06');
});

test('un lien vers une Séance à un jour qui n’existe pas le dit, sans exception', { tag: '@bureau' }, async ({ page }) => {
	await arriver(page, '/grand-conseil?c=vd/2027-13-01');
	await expect(page.getByText(/Aucun objet n° vd\/2027-13-01/)).toBeVisible();
});

test('le filtre de Couverture suit l’adresse quand on reste sur la page', { tag: '@bureau' }, async ({ page }) => {
	await page.goto('/couverture?q=Pully');
	const lignes = page.locator('.tableau tbody tr');
	await expect(lignes).toHaveCount(1);
	await page.locator('header a[href$="couverture"]').click();
	await expect(page).toHaveURL(/\/couverture$/);
	await expect(page.getByRole('searchbox')).toHaveValue('');
	await expect(lignes).toHaveCount(300);

	await page.goBack();
	await expect(page.getByRole('searchbox')).toHaveValue('Pully');
	await expect(lignes).toHaveCount(1);
});

test('un point de l’historique dont le canton ne rend pas la fiche le dit, sans attente sans fin', { tag: '@bureau' }, async ({ page }) => {
	const delivre = { ETAT: 'Permis délivré', DATE_ENQUETE: `Du 01.02.${new Date().getFullYear()} au 02.03.2099` };
	const canton = fauxCanton([entite(260101, {}, [6.658, 46.508]), entite(260102, delivre, [6.659, 46.509])]);
	let fiches = 0;
	await page.route('**/WMSServer?**', async (r) => {
		const url = new URL(r.request().url());
		if (url.searchParams.get('LAYERS') !== COUCHE_PERMIS) return r.fallback();
		const where = url.searchParams.get('layerDefs') ?? '';
		if (where.includes('NO_CAMAC IN')) fiches++;
		const vide = where.includes('NO_CAMAC IN') ? fauxCanton([]) : canton;
		const reponse = await vide.fetch(url);
		await r.fulfill({ body: await reponse.text(), headers: { 'Access-Control-Allow-Origin': '*' } });
	});
	await arriver(page, '/?volet=permis&historique=1');
	const ligne = page.locator('#volet-permis li[data-id="260102"]');
	await expect(ligne).toContainText('le service du canton n’en rend plus la fiche');
	await expect(ligne.locator('[aria-busy]')).toHaveCount(0);
	const demandees = fiches;
	await page.waitForTimeout(1_000);
	expect(fiches).toBe(demandees);
});
