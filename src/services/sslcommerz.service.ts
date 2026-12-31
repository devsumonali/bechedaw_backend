import { ApiError } from '../utils/api-error.ts';

const baseUrl = () =>
    process.env.SSLCOMMERZ_IS_SANDBOX === 'false'
        ? 'https://securepay.sslcommerz.com'
        : 'https://sandbox.sslcommerz.com';

function credentials() {
    const store_id = process.env.SSLCOMMERZ_STORE_ID?.trim();
    const store_passwd = process.env.SSLCOMMERZ_STORE_PASSWORD?.trim();
    if (!store_id || !store_passwd)
        throw new ApiError(
            503,
            'Online payment is not available yet. The store payment credentials are not configured.',
        );
    return { store_id, store_passwd };
}

export const assertGatewayConfigured = () => void credentials();

export const gatewayConfigured = () =>
    Boolean(process.env.SSLCOMMERZ_STORE_ID?.trim() && process.env.SSLCOMMERZ_STORE_PASSWORD?.trim());

export async function openSession(fields: Record<string, string>) {
    const response = await fetch(`${baseUrl()}/gwprocess/v4/api.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...credentials(), ...fields }),
        signal: AbortSignal.timeout(20_000),
    });
    const result = (await response.json()) as {
        status?: string;
        GatewayPageURL?: string;
        failedreason?: string;
    };
    return response.ok && result.status === 'SUCCESS' && result.GatewayPageURL
        ? { url: result.GatewayPageURL }
        : { error: result.failedreason || 'The gateway did not open a payment session.' };
}

export type Validation = {
    status?: string;
    tran_id?: string;
    val_id?: string;
    amount?: string;
    currency?: string;
    bank_tran_id?: string;
    card_type?: string;
    card_brand?: string;
    card_issuer?: string;
    tran_date?: string;
    risk_level?: string;
};

/** Asks SSLCommerz directly about a payment. The browser's own success message is never trusted. */
export async function validateTransaction(validationId: string) {
    const url = new URL(`${baseUrl()}/validator/api/validationserverAPI.php`);
    url.search = new URLSearchParams({
        val_id: validationId,
        ...credentials(),
        format: 'json',
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`SSLCommerz validation returned ${response.status}.`);
    return (await response.json()) as Validation;
}

/** Looks a transaction up by our own id. Returns its validation id when it was paid. */
export async function findPaidValidationId(transactionId: string) {
    const url = new URL(`${baseUrl()}/validator/api/merchantTransIDvalidationAPI.php`);
    url.search = new URLSearchParams({
        ...credentials(),
        tran_id: transactionId,
        format: 'json',
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`SSLCommerz lookup returned ${response.status}.`);
    const result = (await response.json()) as { APIConnect?: string; element?: Validation[] };
    if (result.APIConnect !== 'DONE')
        throw new Error(`SSLCommerz lookup failed: ${result.APIConnect}`);
    return result.element?.find((item) => ['VALID', 'VALIDATED'].includes(String(item.status)))
        ?.val_id;
}

export async function requestRefund(input: {
    bankTransactionId: string;
    refundId: string;
    amount: number;
    reason: string;
}) {
    const url = new URL(`${baseUrl()}/validator/api/merchantTransIDvalidationAPI.php`);
    url.search = new URLSearchParams({
        ...credentials(),
        bank_tran_id: input.bankTransactionId,
        refund_trans_id: input.refundId,
        refund_amount: input.amount.toFixed(2),
        refund_remarks: input.reason.slice(0, 250),
        format: 'json',
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const result = (await response.json()) as {
        APIConnect?: string;
        status?: string;
        refund_ref_id?: string;
        errorReason?: string;
    };
    const accepted =
        response.ok &&
        result.APIConnect === 'DONE' &&
        ['success', 'processing'].includes(String(result.status).toLowerCase());
    return { accepted, reference: result.refund_ref_id, error: result.errorReason };
}
