// What billing/service.ts needs from a payment provider (stripe.ts,
// btcpay.ts): a hosted checkout to send the payer to, and where a payment
// stands.

export interface CheckoutRequest {
  paymentId: string;
  accountId: string;
  /** The payer's address, to fill in on the checkout page. */
  email?: string;
  amountCents: number;
  /** Where the payer comes back to: after paying, and (where the provider tells them apart) after giving up. */
  returnUrl: string;
  cancelUrl: string;
}

export interface ProviderCheckout {
  /** The provider's id for it. */
  ref: string;
  /** The page the payer pays on. */
  url: string;
}

/** A payment as the provider sees it. */
export interface ProviderPayment {
  ref: string;
  status: 'pending' | 'processing' | 'paid' | 'expired' | 'failed';
  /** What was asked for, in cents, and its currency (lower case), when the provider says. */
  amountCents: number | null;
  currency: string | null;
  /** From the metadata the checkout was made with. */
  paymentId: string | undefined;
  accountId: string | undefined;
}

/** A provider could not be reached, or refused a call. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
