import { readFileSync } from 'node:fs';

/**
 * Faux Open-Meteo, pour les scénarios de bout en bout : un `fetch` qui répond à la prévision (`/v1/forecast`) et à
 * l'état du modèle (`meta.json`) par les réponses réelles relevées à Lausanne (`couches/meteo/echantillons/`), et garde
 * la trace de chaque requête. Toute autre adresse répond 404. `panne` le fait répondre 503.
 *
 * Le navigateur du scénario vit à l'heure réelle : les instants des échantillons sont avancés d'un nombre entier
 * d'heures, pour que la requête tombe dans le quart d'heure de `current`, comme quand l'échantillon a été lu. La série
 * garde ainsi ses heures à venir, et ses valeurs restent alignées sur les heures pleines.
 */

const ECHANTILLONS = new URL('../src/lib/couches/meteo/echantillons/', import.meta.url);
const lire = (nom: string) => JSON.parse(readFileSync(new URL(nom, ECHANTILLONS), 'utf8'));
const PREVISION = lire('lausanne.json');
const META = lire('meta.json');

const HEURE_S = 3600;

/** L'échantillon, avancé de `decalage` secondes. */
function avancer(decalage: number) {
	const hourly = { ...PREVISION.hourly, time: PREVISION.hourly.time.map((t: number) => t + decalage) };
	return {
		prevision: { ...PREVISION, current: { ...PREVISION.current, time: PREVISION.current.time + decalage }, hourly },
		meta: Object.fromEntries(
			Object.entries(META).map(([cle, v]) => [cle, cle.endsWith('_time') && typeof v === 'number' ? v + decalage : v])
		)
	};
}

export function fauxMeteo() {
	const requetes: string[] = [];
	let panne = false;

	const fetch = (async (entree: RequestInfo | URL) => {
		const url = new URL(String(entree));
		requetes.push(url.href);
		if (panne) return new Response('', { status: 503 });
		const maintenant = Math.floor(Date.now() / 1000);
		const decalage = Math.floor(maintenant / HEURE_S) * HEURE_S - Math.floor(PREVISION.current.time / HEURE_S) * HEURE_S;
		const { prevision, meta } = avancer(decalage);
		if (url.pathname === '/v1/forecast') return Response.json(prevision);
		if (url.pathname === '/data/meteoswiss_icon_ch1/static/meta.json') return Response.json(meta);
		return new Response('', { status: 404 });
	}) as typeof globalThis.fetch;

	return {
		fetch,
		requetes,
		/** Les requêtes de la prévision seule, sans celles de l'état du modèle. */
		get previsions() {
			return requetes.filter((r) => new URL(r).pathname === '/v1/forecast');
		},
		set panne(v: boolean) {
			panne = v;
		}
	};
}
