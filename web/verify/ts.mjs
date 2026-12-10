// Charge les modules TypeScript du site sous Node (types effacés par Node lui-même) : un import `./x.js` qui n'existe
// pas est cherché en `./x.ts`, comme le fait Vite. Pour les vérificateurs de ce dossier :
//   node --import ./verify/ts.mjs verify/suivi-tableau.mjs
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
	try {
		return await next(specifier, context);
	} catch (e) {
		if (specifier.endsWith('.js') && (specifier.startsWith('.') || specifier.startsWith('#')))
			return next(specifier.slice(0, -3) + '.ts', context);
		throw e;
	}
}`));
