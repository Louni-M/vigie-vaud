const fmt = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtCourt = new Intl.DateTimeFormat('fr-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });

const parse = (iso: string) => new Date(`${iso}T00:00:00`);

export const dateLongue = (iso?: string | null) => (iso ? fmt.format(parse(iso)) : '—');
export const dateCourte = (iso?: string | null) => (iso ? fmtCourt.format(parse(iso)) : '—');

const JOUR_A_LAUSANNE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });
/** Le jour d'un instant à Lausanne, AAAA-MM-JJ. */
export const jourDe = (d: Date) => JOUR_A_LAUSANNE.format(d);

/** L'année qu'il est à Lausanne à cet instant. */
export const anneeDe = (d: Date) => Number(jourDe(d).slice(0, 4));

/** Midi, en UTC, d'un jour AAAA-MM-JJ : un instant (ms) qui tombe ce jour-là à Lausanne, été comme hiver. */
export const midiDe = (jour: string) => Date.parse(`${jour}T12:00:00Z`);

/** Jours entre deux jours AAAA-MM-JJ, quel que soit le fuseau de l'appareil. */
export const joursEntre = (de: string, a: string) => Math.round((midiDe(a) - midiDe(de)) / 86_400_000);

/** Jours restants jusqu'à la fin de l'enquête, jour de fin inclus (0 = dernier jour), depuis un jour de Lausanne. */
export const joursRestants = (fin: string | null | undefined, aujourdhui: string): number | null =>
	fin ? joursEntre(aujourdhui, fin) : null;

/**
 * Le jour AAAA-MM-JJ existe-t-il ? `Date` reporte les jours en trop : le 31 février y deviendrait le 3 mars. Une date
 * venue d'une source ou d'une adresse est donc vérifiée avant d'être lue.
 */
export function jourExiste(jour: string): boolean {
	const ms = /^\d{4}-\d{2}-\d{2}$/.test(jour) ? Date.parse(`${jour}T00:00:00Z`) : NaN;
	return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(jour);
}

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
