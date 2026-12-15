const fmt = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtCourt = new Intl.DateTimeFormat('fr-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });

const parse = (iso: string) => new Date(`${iso}T00:00:00`);

export const dateLongue = (iso?: string | null) => (iso ? fmt.format(parse(iso)) : '—');
export const dateCourte = (iso?: string | null) => (iso ? fmtCourt.format(parse(iso)) : '—');

/** Jours restants jusqu'à la fin de l'enquête, jour de fin inclus (0 = dernier jour). */
export function joursRestants(fin?: string | null, aujourdhui = new Date()): number | null {
	if (!fin) return null;
	const today = new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate());
	return Math.round((parse(fin).getTime() - today.getTime()) / 86_400_000);
}

const JOUR_A_LAUSANNE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });
/** Le jour d'un instant à Lausanne, AAAA-MM-JJ. */
export const jourDe = (d: Date) => JOUR_A_LAUSANNE.format(d);

const HEURE_A_LAUSANNE = new Intl.DateTimeFormat('fr-CH', {
	hour: 'numeric',
	minute: '2-digit',
	hourCycle: 'h23',
	timeZone: 'Europe/Zurich'
});
/**
 * L'heure d'un instant à Lausanne, quel que soit le fuseau de l'appareil : « 17 h 23 », et « 2 h » à l'heure pile.
 * Elle ne se coupe pas en fin de ligne : ses espaces sont insécables (U+00A0).
 */
export function heureDe(d: Date | number): string {
	const [h, m] = HEURE_A_LAUSANNE.format(d).split(':').map(Number);
	return `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
}
