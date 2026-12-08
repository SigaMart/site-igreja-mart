// Endereço antigo do link bio: manda para /bio/
export const prerender = false;
export const GET = ({ url }: { url: URL }) => Response.redirect(new URL('/bio/' + url.search, url), 301);
