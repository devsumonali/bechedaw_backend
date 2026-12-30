const trimSlash = (value: string) => value.replace(/\/+$/, '');

/** Browser origins allowed to call the API. FRONTEND_ORIGIN accepts a comma-separated list. */
export const frontendOrigins = () =>
    (process.env.FRONTEND_ORIGIN || 'http://localhost:3000')
        .split(',')
        .map((origin) => trimSlash(origin.trim()))
        .filter(Boolean);

/** The site that buyers are sent back to after payment. */
export const frontendUrl = () => frontendOrigins()[0];

/** The origin Better Auth uses for cookies, JWT issuer, and OAuth callbacks. */
export const authUrl = () =>
    trimSlash(process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || 4000}`);

/** The public origin that the payment gateway posts its callbacks to. */
export const apiUrl = () => trimSlash(process.env.API_PUBLIC_URL || authUrl());

/** True when the auth server and the website are on different production hosts. */
export function usesCrossSiteCookies() {
    if (!authUrl().startsWith('https://')) return false;
    return !frontendOrigins().includes(new URL(authUrl()).origin);
}
