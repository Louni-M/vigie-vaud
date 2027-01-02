import type { Page } from '@playwright/test';
import { arriver, expect, test } from './banc.js';

/*
 * Les feuilles du panneau sur bureau : la feuille d'une rubrique sort en bulle de sa ligne au sommaire, ou du coin en
 * haut à gauche du panneau quand elle remplace une autre rubrique, et y rentre au retour au sommaire. La géométrie et
 * la fluidité de la bulle sont prouvées par les tests de `registre/bulle` ; ces scénarios prouvent ce qu'un test
 * unitaire ne voit pas : le montage des transitions par Svelte, la superposition des feuilles et le focus.
 *
 * La suite tourne en mouvements réduits (`playwright.config.ts`) : la bulle n'y est qu'un fondu. Les scénarios de la
 * bulle elle-même la rétablissent.
 */

const sommaire = (page: Page) => page.getByRole('region', { name: 'Ce que montre Vigie Vaud' });
const ligne = (page: Page, nom: string) => sommaire(page).getByRole('link', { name: new RegExp(`^${nom}`) });
const feuilles = (page: Page) => page.locator('#carte > .volet > .feuille');

/** Ce que porte chaque feuille du panneau à chaque image, relevé dans la page dès son chargement. */
interface Image {
	/** L'identifiant de ce que la feuille contient (`volet-routes`), ou sa classe (`sommaire`). */
	feuille: string;
	clip: string;
	transform: string;
}

/** Relève, à chaque image et dès le chargement de la page, le clip et la transformation de chaque feuille. */
async function releverLesImages(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { images: Image[][] };
		w.images = [];
		const image = () => {
			const fs = [...document.querySelectorAll<HTMLElement>('#carte > .volet > .feuille')];
			w.images.push(
				fs.map((f) => ({
					feuille: f.firstElementChild?.id || (f.firstElementChild?.classList[0] ?? ''),
					clip: f.style.clipPath,
					transform: f.style.transform
				}))
			);
			requestAnimationFrame(image);
		};
		requestAnimationFrame(image);
	});
}
const images = (page: Page) => page.evaluate(() => (window as unknown as { images: Image[][] }).images);

/**
 * Le premier clip relevé sur la feuille `id` : le cercle de départ de sa bulle. Le focus et l'adresse peuvent changer
 * avant l'image qui montre la feuille : on attend ce premier relevé, sans en chercher un autre ensuite.
 */
async function premierClip(page: Page, id: string) {
	const premier = async () => (await images(page)).flat().find((f) => f.feuille === id)?.clip;
	await expect.poll(premier, `une image de la feuille ${id}`).toBeDefined();
	return premier();
}

/** Le centre et le rayon d'un `circle(… px at … px … px)`. */
function cercle(clip: string | undefined) {
	const m = clip?.match(/^circle\(([\d.]+)px at ([\d.-]+)px ([\d.-]+)px\)$/);
	expect(m, `un cercle, et non « ${clip} »`).toBeTruthy();
	return { r: Number(m![1]), x: Number(m![2]), y: Number(m![3]) };
}

test.describe('sur bureau', { tag: '@bureau' }, () => {
	/*
	 * Le Volet d'une couche est un module chargé à part, à sa première ouverture : la feuille ne doit apparaître qu'avec
	 * son contenu, sans quoi sa bulle s'ouvre sur sa seule tête, le sommaire se replie à cette taille, et la liste
	 * arrive d'un coup à la fin. Les modules du site sont retardés une fois la page chargée, comme sur un vrai réseau :
	 * servis par `vite preview`, ils arriveraient avant la première image.
	 */
	test('la feuille d’une rubrique ouverte pour la première fois apparaît avec sa liste', async ({ page }) => {
		await arriver(page, '/');
		await expect(ligne(page, 'Routes')).toBeVisible();
		await page.route('**/_app/immutable/**', async (route) => {
			await new Promise((fin) => setTimeout(fin, 300));
			await route.fallback();
		});

		// À chaque image, jusqu'à la première où la feuille Routes est là : a-t-elle déjà sa légende ?
		await page.evaluate(() => {
			const w = window as unknown as { premiereImage?: boolean };
			const image = () => {
				const volet = document.getElementById('volet-routes');
				if (!volet) return requestAnimationFrame(image);
				w.premiereImage = volet.querySelector('[aria-label^="Sortes affichées"]') !== null;
			};
			requestAnimationFrame(image);
		});
		await ligne(page, 'Routes').click();

		const volet = page.getByRole('region', { name: 'Routes' });
		await expect(volet.getByRole('group', { name: /^Sortes affichées/ })).toBeVisible();
		const premiereImage = () => page.evaluate(() => (window as unknown as { premiereImage?: boolean }).premiereImage);
		// La légende peut être dans la page avant l'image qui la relève : on attend ce relevé, qui ne change plus ensuite.
		await expect.poll(premiereImage, 'une image de la feuille').toBeDefined();
		expect(await premiereImage(), 'la légende de la feuille, dès sa première image').toBe(true);
	});

	test('une feuille dont la liste n’a pas pu se charger s’affiche quand même, et le dit', async ({ page }) => {
		await arriver(page, '/');
		await expect(ligne(page, 'Routes')).toBeVisible();
		// Seul le module du Volet des routes (celui qui porte la légende) ne se charge pas : son nom change à chaque
		// construction, on le reconnaît à son contenu.
		await page.route('**/_app/immutable/**', async (route) => {
			const reponse = await route.fetch();
			if ((await reponse.text()).includes('Sortes affichées')) return route.abort();
			await route.fulfill({ response: reponse });
		});

		await ligne(page, 'Routes').click();
		await expect(page).toHaveURL(/volet=routes/);
		await expect(page.getByRole('region', { name: 'Routes' })).toContainText('La liste n’a pas pu être chargée');
		await expect(sommaire(page)).toHaveCount(0);
		// Le code de la carte peut encore se charger : sa réponse, jetée avec la page, ferait échouer un scénario réussi.
		await page.unrouteAll({ behavior: 'ignoreErrors' });
	});

	test.describe('pendant que la liste d’une rubrique se charge', () => {
		test.beforeEach(async ({ page }) => {
			await arriver(page, '/');
			await expect(ligne(page, 'Routes')).toBeVisible();
			await page.route('**/_app/immutable/**', async (route) => {
				await new Promise((fin) => setTimeout(fin, 800));
				await route.fallback();
			});
		});

		test('une autre rubrique choisie entre-temps l’emporte, avec le focus sur son titre', async ({ page }) => {
			// À chaque image : la feuille Routes, abandonnée, ne doit jamais paraître.
			await page.evaluate(() => {
				const w = window as unknown as { routesVue?: boolean };
				const image = () => {
					if (document.getElementById('volet-routes')) w.routesVue = true;
					requestAnimationFrame(image);
				};
				requestAnimationFrame(image);
			});
			await ligne(page, 'Routes').click();
			await expect(page).toHaveURL(/volet=routes/);
			// Le sommaire reste affiché tant que la liste des routes se charge.
			await ligne(page, 'Permis de construire').click();

			await expect(page.getByRole('heading', { name: 'Permis de construire', level: 2 })).toBeFocused();
			await page.waitForTimeout(1500);
			const routesVue = await page.evaluate(() => (window as unknown as { routesVue?: boolean }).routesVue);
			expect(routesVue, 'la feuille Routes affichée un instant').toBeUndefined();
			await expect(page).toHaveURL(/volet=permis/);
		});

		test('revenu au sommaire avant l’affichage, la rubrique rouverte par Suivant ne prend pas le focus', async ({
			page
		}) => {
			await ligne(page, 'Routes').click();
			await expect(page).toHaveURL(/volet=routes/);
			await page.goBack();
			await expect(page).not.toHaveURL(/volet=/);
			await page.waitForTimeout(1500);

			await page.goForward();
			const titre = page.getByRole('heading', { name: 'Routes', level: 2 });
			await expect(titre).toBeVisible();
			await page.waitForTimeout(300);
			await expect(titre).not.toBeFocused();
		});
	});

	test.describe('avec les mouvements', () => {
		test.use({ reducedMotion: 'no-preference' });

		test('la feuille ouverte depuis le sommaire sort en bulle de la ligne de sa rubrique', async ({ page }) => {
			await releverLesImages(page);
			await arriver(page, '/');
			await expect(ligne(page, 'Permis de construire')).toBeVisible();
			const depart = await page.evaluate(() => {
				const l = document.querySelector('.sommaire [data-rubrique="permis"]')!.getBoundingClientRect();
				const f = document.querySelector('#carte > .volet > .feuille')!.getBoundingClientRect();
				return { x: l.left + l.width / 2 - f.left, y: l.top + l.height / 2 - f.top, r: l.height / 2 };
			});

			await ligne(page, 'Permis de construire').click();
			await expect(page.getByRole('heading', { name: 'Permis de construire', level: 2 })).toBeFocused();
			await expect(page).toHaveURL(/volet=permis/);

			const c = cercle(await premierClip(page, 'volet-permis'));
			expect(Math.abs(c.x - depart.x)).toBeLessThan(3);
			expect(Math.abs(c.y - depart.y)).toBeLessThan(3);
			expect(Math.abs(c.r - depart.r)).toBeLessThan(3);

			// La bulle finie, le sommaire est retiré, et la feuille ne garde rien de la bulle.
			await page.waitForTimeout(800);
			await expect(feuilles(page)).toHaveCount(1);
			await expect(feuilles(page)).toHaveAttribute('style', /^\s*$/);
		});

		test('Échap fait rentrer la feuille dans sa ligne, au-dessus du sommaire, qui reprend le focus', async ({
			page
		}) => {
			await releverLesImages(page);
			await arriver(page, '/?volet=routes');
			const titre = page.getByRole('heading', { name: 'Routes', level: 2 });
			// Le compte des restrictions : la DGMR factice n'en a aucune.
			const COMPTE = 'Aucune restriction de circulation dans la zone affichée';
			await expect(page.getByRole('region', { name: 'Routes' })).toContainText(COMPTE);
			await titre.focus();

			// Échap, et l'état juste après, dans la page : un aller-retour de plus pourrait durer plus que la sortie.
			const pendant = await page.evaluate(async (compte) => {
				document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
				await new Promise((fin) => setTimeout(fin));
				return [...document.querySelectorAll<HTMLElement>('#carte > .volet > .feuille')].map((f) => ({
					feuille: f.firstElementChild?.id || f.firstElementChild?.classList[0],
					inerte: f.inert,
					compte: f.querySelector('#volet-routes')?.textContent?.includes(compte) ?? false
				}));
			}, COMPTE);
			// Pendant la sortie, les deux feuilles sont là : celle de Routes, inerte, garde son compte et sa liste.
			expect(pendant).toEqual([
				{ feuille: 'sommaire', inerte: false, compte: false },
				{ feuille: 'volet-routes', inerte: true, compte: true }
			]);

			await page.waitForTimeout(500);
			await expect(feuilles(page)).toHaveCount(1);
			await expect(ligne(page, 'Routes')).toBeFocused();
			await expect(page).not.toHaveURL(/volet=/);
			// La feuille Routes s'est resserrée en cercle, par-dessus le sommaire.
			const sortie = (await images(page)).filter((i) => i.length === 2).map((i) => i[1]);
			expect(sortie.some((f) => f.feuille === 'volet-routes' && /^circle\(/.test(f.clip))).toBe(true);
		});

		test('un dossier choisi dans la recherche sort du coin en haut à gauche, par-dessus Routes', async ({ page }) => {
			await releverLesImages(page);
			await arriver(page, '/?volet=routes');
			await expect(page.getByRole('heading', { name: 'Routes', level: 2 })).toBeVisible();

			await page.getByRole('searchbox').fill('260102');
			await page.getByRole('button', { name: /Dossier CAMAC n° 260102/ }).click();

			await expect(page.getByRole('heading', { name: 'Permis de construire', level: 2 })).toBeVisible();
			await expect(page).toHaveURL(/d=260102/);
			await expect(page).not.toHaveURL(/volet=/);
			expect(cercle(await premierClip(page, 'volet-permis'))).toEqual({ r: 0, x: 0, y: 0 });
			// Routes reste dessous, sans se fermer en bulle : elle se replie sous la nouvelle feuille.
			const routes = (await images(page)).flat().filter((f) => f.feuille === 'volet-routes' && f.clip);
			expect(routes.length).toBeGreaterThan(0);
			for (const f of routes) expect(f.clip).toMatch(/^inset\(/);
		});

		for (const adresse of ['/?volet=routes', '/commune/pully?d=260101'])
			test(`l’arrivée sur ${adresse} affiche le panneau sans bulle`, async ({ page }) => {
				await releverLesImages(page);
				await arriver(page, adresse);
				await expect(page.locator('#carte > .volet .volet h2')).toBeVisible();
				await page.waitForTimeout(800);
				const animees = (await images(page)).flat().filter((f) => f.clip || f.transform);
				expect(animees, 'feuilles animées à l’arrivée').toEqual([]);
				await expect(feuilles(page)).toHaveCount(1);
			});
	});
});

test('sur téléphone, la vue Sujets passe du sommaire à une rubrique sans feuille superposée', { tag: '@telephone' }, async ({
	page
}) => {
	await arriver(page, '/');
	await ligne(page, 'Routes').click();
	await expect(page.getByRole('heading', { name: 'Routes', level: 2 })).toBeVisible();
	await expect(sommaire(page)).toHaveCount(0);
	await expect(page.locator('.feuille')).toHaveCount(0);
});
