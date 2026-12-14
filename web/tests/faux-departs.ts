/**
 * Faux tableau des départs de transport.opendata.ch, pour les scénarios de bout en bout : un `fetch` qui répond aux
 * seules requêtes `stationboard`, avec des départs placés autour de l'heure de la requête (le navigateur du scénario
 * vit à l'heure réelle), et garde la trace de chacune. `panne` le fait répondre 503.
 *
 * Les départs : un train parti il y a 5 min, un IR 15 parti à l'heure prévue il y a 1 min mais en retard de 3 min
 * (encore attendu : il doit rester affiché), un R 4 à l'heure dans 6 min, un R 20 sans temps réel dans 12 min.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** « 2026-12-10T17:23:00+0100 », l'écriture du service, à l'heure de Lausanne. */
function ecriture(ms: number): string {
	const parties = Object.fromEntries(
		new Intl.DateTimeFormat('en-CA', {
			timeZone: 'Europe/Zurich',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
			timeZoneName: 'longOffset'
		})
			.formatToParts(ms)
			.map((p) => [p.type, p.value])
	);
	const decalage = (parties.timeZoneName as string).replace('GMT', '').replace(':', '') || '+0000';
	return `${parties.year}-${parties.month}-${parties.day}T${parties.hour}:${parties.minute}:00${decalage}`;
}

export function fauxDeparts() {
	const requetes: string[] = [];
	let panne = false;

	const fetch = (async (entree: RequestInfo | URL) => {
		const url = String(entree);
		requetes.push(url);
		if (panne) return new Response('', { status: 503 });
		const maintenant = Math.floor(Date.now() / 60_000) * 60_000;
		const depart = (minutes: number, delay: number | null, category: string, number: string, to: string) => ({
			stop: { departure: ecriture(maintenant + minutes * 60_000), delay, platform: `${pad(Math.abs(minutes) % 9) || '1'}`, prognosis: {} },
			category,
			number,
			to,
			operator: 'SBB'
		});
		return Response.json({
			stationboard: [
				depart(-5, 0, 'S', '1', 'Grandson'),
				depart(-1, 3, 'IR', '15', 'Genève-Aéroport'),
				depart(6, 0, 'R', '4', 'Vallorbe'),
				depart(12, null, 'R', '20', 'Echallens')
			]
		});
	}) as typeof globalThis.fetch;

	return {
		fetch,
		requetes,
		set panne(v: boolean) {
			panne = v;
		}
	};
}
