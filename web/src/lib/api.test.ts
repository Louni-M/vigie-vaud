import { afterEach, describe, expect, it, vi } from 'vitest';
import { delaiExpire, sansReponse } from '#tests/sans-reponse.js';
import { entite, fauxCanton } from '#tests/faux-canton.js';
import { reponseXml, xmlWms } from '#tests/faux-wms.js';
import {
	adresseWms,
	appelWms,
	chercherSansTroncature,
	creerClientCanton,
	ErreurApi,
	lireReponseWms,
	pixelCarre,
	PLEIN,
	type EntiteWms
} from './api.js';

vi.mock('$app/env', () => ({ browser: true }));

const NOM = { sujet: 'Le service du canton', complement: 'du service du canton' };

describe('un appel au WMS du canton', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('dit que le service ne répond pas quand il dépasse le délai d’attente partagé', async () => {
		vi.stubGlobal('navigator', { onLine: true });
		const delai = delaiExpire();
		const appel = appelWms(sansReponse, NOM, 'https://canton/WMSServer');
		await expect(appel).rejects.toBeInstanceOf(ErreurApi);
		await expect(appel).rejects.toMatchObject({ message: 'Le service du canton ne répond pas.', hors_ligne: false });
		expect(delai).toHaveBeenCalledWith(20_000);
	});

	it('dit le service injoignable quand le réseau tombe, hors ligne si le navigateur le dit', async () => {
		vi.stubGlobal('navigator', { onLine: false });
		const appel = appelWms(() => Promise.reject(new TypeError('réseau')), NOM, 'https://c');
		await expect(appel).rejects.toMatchObject({ message: 'Le service du canton est injoignable.', hors_ligne: true });
	});

	it('ne dit pas hors ligne un délai dépassé, même quand le navigateur se dit hors ligne', async () => {
		vi.stubGlobal('navigator', { onLine: false });
		delaiExpire();
		await expect(appelWms(sansReponse, NOM, 'https://c')).rejects.toMatchObject({ hors_ligne: false });
	});

	it('dit illisible une réponse dont le corps ne se lit pas', async () => {
		const casse = { ok: true, status: 200, text: () => Promise.reject(new TypeError('flux')) } as unknown as Response;
		await expect(appelWms(async () => casse, NOM, 'https://c')).rejects.toMatchObject({
			message: 'Réponse illisible du service du canton.'
		});
	});

	it('refuse de s’exécuter hors du navigateur, sans appeler le canton', async () => {
		vi.resetModules();
		vi.doMock('$app/env', () => ({ browser: false }));
		try {
			const { appelWms: horsNavigateur } = await import('./api.js');
			const f = vi.fn();
			await expect(horsNavigateur(f, NOM, 'https://c')).rejects.toThrow('appel réservé au navigateur');
			expect(f).not.toHaveBeenCalled();
		} finally {
			vi.doUnmock('$app/env');
			vi.resetModules();
		}
	});

	it('dit le code d’une erreur HTTP, et la raison d’une exception WMS rendue en HTTP 200', async () => {
		const http = appelWms(async () => new Response('', { status: 404 }), NOM, 'https://c');
		await expect(http).rejects.toMatchObject({ message: 'Le service du canton a répondu 404.' });
		const exception = appelWms(async () => reponseXml(EXCEPTION), NOM, 'https://c');
		await expect(exception).rejects.toMatchObject({
			message: 'Erreur du service du canton : Parameter \'layers\' contains unacceptable layer names..'
		});
	});
});

/** Une exception WMS telle que le canton la rend (HTTP 200), le 9 décembre 2026. */
const EXCEPTION = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<ServiceExceptionReport version="1.3.0"
  xmlns="http://www.opengis.net/ogc"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.opengis.net/ogc http://schemas.opengis.net/wms/1.3.0/exceptions_1_3_0.xsd">
  <ServiceException code="LayerNotDefined">
Parameter 'layers' contains unacceptable layer names.
  </ServiceException>
</ServiceExceptionReport>`;

describe('la lecture d’une réponse du WMS', () => {
	it('lit les champs sous leurs alias, « Null » comme null, et le point en longitude et latitude', () => {
		const xml = xmlWms('c', [
			{ champs: { OBJECTID: 7, 'N° CAMAC': 12, 'Avis d’enquête': 'https://x/?a=1&b=2', Description: null }, point: [6.5, 46.5] }
		]);
		expect(lireReponseWms(xml)).toEqual([
			{
				champs: { OBJECTID: '7', 'N° CAMAC': '12', 'Avis d’enquête': 'https://x/?a=1&b=2', Description: null },
				geometrie: { point: [6.5, 46.5] }
			}
		]);
	});

	it('lit une polyligne en ses chemins, et une valeur hors CDATA avec ses entités XML', () => {
		const xml = xmlWms('c', [{ champs: { OBJECTID: 1 }, lignes: [[[6, 46], [6.1, 46.1]], [[6.2, 46.2], [6.3, 46.3]]] }])
			.replace('<![CDATA[1]]>', '&#49;&#x30;&#X0;&lt;');
		expect(lireReponseWms(xml)).toEqual([
			{ champs: { OBJECTID: '10&#X0;<' }, geometrie: { lignes: [[[6, 46], [6.1, 46.1]], [[6.2, 46.2], [6.3, 46.3]]] } }
		]);
	});

	it('rend une géométrie vide comme absente', () => {
		const xml = xmlWms('c', [{ champs: { OBJECTID: 1 }, point: [6.5, 46.5] }]).replace(
			/<esri_wms:FieldGeometry>[\s\S]*?<\/esri_wms:FieldGeometry>/,
			'<esri_wms:FieldGeometry></esri_wms:FieldGeometry>'
		);
		expect(lireReponseWms(xml)).toEqual([{ champs: { OBJECTID: '1' }, geometrie: null }]);
	});

	// Audit B01 : `Number('')` vaut 0, et un vertex perdu déformait tout le tracé.
	it.each(['6.5,', ',46.5', ' , ', 'NaN,46.5', '0,0', '46.5,6.5', '1e1,46.5', '6.5'])(
		'rend une géométrie dont un point est « %s » comme absente',
		(point) => {
			const dossier = xmlWms('c', [{ champs: { OBJECTID: 1 }, point: [6.51, 46.51] }]);
			const trace = xmlWms('c', [{ champs: { OBJECTID: 1 }, lignes: [[[6.4, 46.4], [6.51, 46.51]], [[6.2, 46.2], [6.3, 46.3]]] }]);
			for (const xml of [dossier, trace]) {
				const abime = xml.replace(/>6\.510*,46\.510*</, `>${point}<`);
				expect(abime).not.toBe(xml);
				expect(lireReponseWms(abime)).toEqual([{ champs: { OBJECTID: '1' }, geometrie: null }]);
			}
		}
	);

	it('rend une liste vide pour une réponse sans entité, et rejette ce qui n’est pas une réponse du WMS', () => {
		expect(lireReponseWms(xmlWms('c', []))).toEqual([]);
		expect(() => lireReponseWms('<html>404</html>')).toThrow('réponse sans FeatureInfoResponse');
		expect(() => lireReponseWms(EXCEPTION)).toThrow("Parameter 'layers' contains unacceptable layer names.");
		// Une description qui cite le mot n'est pas une exception.
		const cite = xmlWms('c', [{ champs: { OBJECTID: 1, Description: 'ServiceException' } }]);
		expect(lireReponseWms(cite)).toEqual([{ champs: { OBJECTID: '1', Description: 'ServiceException' }, geometrie: null }]);
	});
});

describe('l’adresse d’une demande', () => {
	it('demande un seul pixel, filtré par layerDefs, au format qui porte la géométrie', () => {
		const p = new URL(adresseWms('vd.demande_permis_construire', "ETAT = 'X'")).searchParams;
		expect(Object.fromEntries(p)).toEqual({
			SERVICE: 'WMS',
			VERSION: '1.3.0',
			LAYERS: 'vd.demande_permis_construire',
			QUERY_LAYERS: 'vd.demande_permis_construire',
			STYLES: '',
			I: '0',
			J: '0',
			REQUEST: 'GetFeatureInfo',
			CRS: 'CRS:84',
			BBOX: '5.9,46.1,7.3,47',
			WIDTH: '1',
			HEIGHT: '1',
			INFO_FORMAT: 'application/vnd.esri.wms_raw_xml',
			FEATURE_COUNT: String(PLEIN),
			layerDefs: JSON.stringify({ 'vd.demande_permis_construire': "ETAT = 'X'" })
		});
	});

	it('pose pour une emprise un pixel carré dont la zone touchée (3 côtés de son coin nord-ouest) la couvre', () => {
		for (const emprise of [
			[6.6, 46.5, 6.7, 46.55],
			[6.6, 46.4, 6.62, 46.6],
			[6.0, 46.0, 6.0001, 46.0001]
		] as const) {
			const [w, s, e, n] = pixelCarre([...emprise]);
			const cote = e - w;
			expect(n - s).toBeCloseTo(cote, 12);
			const zone = [w - 3 * cote, n - 3 * cote, w + 3 * cote, n + 3 * cote];
			expect(zone[0]).toBeLessThan(emprise[0]);
			expect(zone[1]).toBeLessThan(emprise[1]);
			expect(zone[2]).toBeGreaterThan(emprise[2]);
			expect(zone[3]).toBeGreaterThan(emprise[3]);
			// Avec de la marge de chaque côté, sans la dépasser de beaucoup : la zone touchée s'étend entre 0,55 et 0,65
			// fois la plus grande dimension de l'emprise de part et d'autre de son centre.
			const grand = Math.max(emprise[2] - emprise[0], emprise[3] - emprise[1]);
			expect(3 * cote).toBeGreaterThanOrEqual(0.55 * grand);
			expect(3 * cote).toBeLessThanOrEqual(0.65 * grand);
			expect([w, n]).toEqual([(emprise[0] + emprise[2]) / 2, (emprise[1] + emprise[3]) / 2]);
		}
	});
});

/*
 * Le découpage des réponses pleines, contre un serveur modèle : il garde au plus PLEIN entités, dans un ordre sans
 * rapport avec les OBJECTID, et applique les bornes que le découpage ajoute à la clause.
 */
function serveurModele(ids: number[], graine: number) {
	const demandes: string[] = [];
	const ordre = (id: number) => Math.imul(id ^ graine, 2654435761) >>> 0;
	const demander = async (where: string): Promise<EntiteWms[]> => {
		demandes.push(where);
		const apres = Number(where.match(/OBJECTID > (\d+)/)?.[1] ?? -Infinity);
		const jusqua = Number(where.match(/OBJECTID <= (\d+)/)?.[1] ?? Infinity);
		return ids
			.filter((id) => id > apres && id <= jusqua)
			.sort((a, b) => ordre(a) - ordre(b))
			.slice(0, PLEIN)
			.map((id) => ({ champs: { OBJECTID: String(id) }, geometrie: null }));
	};
	return { demander, demandes };
}

/** Un tirage reproductible. */
function tirage(graine: number) {
	let x = graine >>> 0 || 1;
	return () => ((x = Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32;
}

describe('le client du canton, pour une emprise', () => {
	it('rend les dossiers sur ses quatre bords et ses quatre coins, et seulement eux', async () => {
		const [w, s, e, n] = [6.9, 46.2, 7.15, 46.35];
		const [x, y] = [(w + e) / 2, (s + n) / 2];
		const bords: [number, number][] = [[w, y], [e, y], [x, s], [x, n], [w, s], [w, n], [e, s], [e, n]];
		const dehors: [number, number][] = [[w - 0.001, y], [e + 0.001, y], [x, s - 0.001], [x, n + 0.001]];
		const canton = fauxCanton([...bords, ...dehors].map((xy, i) => entite(i + 1, {}, xy)));

		const lus = await creerClientCanton(canton.fetch).chercher({ where: '1=1', enveloppe: [w, s, e, n] });

		expect(lus.map((d) => d.attributes.NO_CAMAC).sort((a, b) => Number(a) - Number(b))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	});
});

describe('le découpage des réponses pleines', () => {
	it('coupe une réponse pleine à la médiane des OBJECTID reçus, quel que soit leur ordre', async () => {
		const { demander, demandes } = serveurModele(
			Array.from({ length: PLEIN }, (_, i) => i + 1),
			3
		);
		await chercherSansTroncature(demander, "ETAT = 'X'");
		expect(demandes).toEqual([
			"ETAT = 'X'",
			"(ETAT = 'X') AND OBJECTID <= 1000",
			"(ETAT = 'X') AND OBJECTID > 1000"
		]);
	});

	it('rend exactement l’ensemble filtré, sans doublon, sans manque, pour des tailles et des trous variés', async () => {
		for (let graine = 1; graine <= 40; graine++) {
			const hasard = tirage(graine);
			const n = Math.floor(hasard() * 9000);
			const ids = new Set<number>();
			while (ids.size < n) ids.add(1 + Math.floor(hasard() * 200_000));
			const { demander, demandes } = serveurModele([...ids], graine);

			const rendu = await chercherSansTroncature(demander, "ETAT = 'X'");

			const recus = rendu.map((e) => Number(e.champs.OBJECTID));
			expect(new Set(recus).size).toBe(recus.length);
			expect(new Set(recus)).toEqual(ids);
			// Chaque demande garde la clause de départ, entre parenthèses dès qu'elle est bornée.
			for (const d of demandes) expect(d === "ETAT = 'X'" || d.startsWith("(ETAT = 'X') AND OBJECTID")).toBe(true);
		}
	});

	it('n’envoie qu’une demande quand la réponse n’est pas pleine', async () => {
		const { demander, demandes } = serveurModele([1, 2, 3], 1);
		expect(await chercherSansTroncature(demander, '1=1')).toHaveLength(3);
		expect(demandes).toEqual(['1=1']);
	});

	it('découpe une réponse de PLEIN entités exactement, puisqu’elle peut en taire d’autres', async () => {
		const ids = Array.from({ length: PLEIN }, (_, i) => i + 1);
		const { demander, demandes } = serveurModele(ids, 3);
		expect(await chercherSansTroncature(demander, '1=1')).toHaveLength(PLEIN);
		expect(demandes.length).toBe(3);
	});

	it('rejette une réponse pleine dont les entités n’ont pas d’OBJECTID', async () => {
		const pleine = Array.from({ length: PLEIN }, () => ({ champs: {}, geometrie: null }));
		await expect(chercherSansTroncature(async () => pleine, '1=1')).rejects.toBeInstanceOf(ErreurApi);
	});
});
