// Empaqueta dist/ para Cloudflare Workers: los archivos viven bajo /<prefijo>/ (igual que el base de Vite),
// el index.html también va en la raíz (fallback de la SPA) y "/" redirige a /<prefijo>/.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'fs';
const prefix = process.argv[2];
rmSync('dist-cf', { recursive: true, force: true });
mkdirSync(`dist-cf/${prefix}`, { recursive: true });
cpSync('dist', `dist-cf/${prefix}`, { recursive: true });
cpSync('dist/index.html', 'dist-cf/index.html');
writeFileSync('dist-cf/_redirects', `/ /${prefix}/ 302\n`);
