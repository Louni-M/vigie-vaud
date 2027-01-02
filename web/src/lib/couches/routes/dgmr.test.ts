import { describe, expect, it, vi } from 'vitest';
import { fauxDgmr, heureLocale, restriction } from '#tests/faux-dgmr.js';
import { creerClientDgmr, dateDgmr } from './dgmr.js';

vi.mock('$app/env', () => ({ browser: true }));

describe('une date de la DGMR écrite par le WMS', () => {
	it('redevient des millisecondes, composantes codées comme de l’UTC, minuit compris', () => {
		expect(dateDgmr('22.09.2026')).toBe(heureLocale('2026-09-22'));
		expect(dateDgmr('14.12.2026 07:00:00')).toBe(heureLocale('2026-12-14T07:00'));
		expect(dateDgmr('29.10.2026 23:59:00')).toBe(heureLocale('2026-10-29T23:59'));
		expect(dateDgmr('01.03.2027 05:30')).toBe(heureLocale('2027-03-01T05:30'));
	});

	it('vaut null pour un jour ou une heure qui n’existe pas, plutôt que le jour suivant', () => {
		for (const s of ['31.02.2027', '31.02.2027 07:00:00', '00.01.2027', '01.13.2027', '01.03.2027 25:00'])
			expect(dateDgmr(s)).toBeNull();
	});

	it('vaut null quand elle est vide ou illisible', () => {
		for (const s of [null, '', 'Null', '2026-09-22', '22.9.2026', '22.09.2026 7h']) expect(dateDgmr(s)).toBeNull();
	});
});

describe('le client de la DGMR', () => {
	it('rend une restriction telle que l’API REST la rendait : noms de champs, dates en millisecondes, GeoJSON', async () => {
		const r = restriction(
			41,
			{ DATE_DEBUT: heureLocale('2026-10-26T19:30'), HEURE_DEBUT: '19:30', REMARQUE: null },
			[
				[[6.66, 46.5], [6.67, 46.5]],
				[[6.68, 46.5], [6.69, 46.5]]
			]
		);
		const dgmr = fauxDgmr({ enCours: [r] });

		const [lu] = await creerClientDgmr(dgmr.fetch).chercher('en_cours', '1=1');

		const { ENTITE: _e, ARRDT: _a, ...attendus } = r.properties;
		expect(lu).toEqual({ properties: attendus, geometry: r.geometry });
	});

	it('rejette une réponse dont une date écrite ne se lit pas, plutôt que de la dater de 1970', async () => {
		const dgmr = fauxDgmr({ enCours: [restriction(7)] });
		const illisible: typeof fetch = async (u, i) => {
			const r = await dgmr.fetch(u, i);
			return new Response((await r.text()).replace(/\d{2}\.\d{2}\.\d{4}/, '2026-09-22'), r);
		};
		await expect(creerClientDgmr(illisible).chercher('en_cours', '1=1')).rejects.toMatchObject({
			message: 'Réponse illisible de la DGMR : date « 2026-09-22 ».'
		});
	});

	it('rejette une réponse dont une date manque, plutôt que de la dater de 1970', async () => {
		// Le faux type ses restrictions comme le site les voit, dates toujours écrites : on force une date vide.
		for (const champ of ['DATE_DEBUT', 'DATE_FIN']) {
			const dgmr = fauxDgmr({ enCours: [restriction(7, { [champ]: null as unknown as number })] });
			await expect(creerClientDgmr(dgmr.fetch).chercher('en_cours', '1=1')).rejects.toMatchObject({
				message: 'Réponse illisible de la DGMR : date absente.'
			});
		}
	});

	it('rend une restriction sans tracé sans géométrie', async () => {
		const dgmr = fauxDgmr({ enCours: [restriction(7)] });
		const sansTrace: typeof fetch = async (u, i) => {
			const r = await dgmr.fetch(u, i);
			const xml = (await r.text()).replace(
				/<esri_wms:FieldGeometry>[\s\S]*?<\/esri_wms:FieldGeometry>/,
				'<esri_wms:FieldGeometry></esri_wms:FieldGeometry>'
			);
			return new Response(xml, r);
		};
		const [lu] = await creerClientDgmr(sansTrace).chercher('en_cours', '1=1');
		expect(lu.geometry).toBeNull();
	});

	it('rend une ligne seule en LineString', async () => {
		const dgmr = fauxDgmr({ aVenir: [restriction(7)] });
		const [lu] = await creerClientDgmr(dgmr.fetch).chercher('a_venir', '1=1');
		expect(lu.geometry).toEqual({ type: 'LineString', coordinates: restriction(7).geometry.coordinates });
	});
});
