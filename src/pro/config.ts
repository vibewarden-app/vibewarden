import { tr } from '../core/i18n.ts';
import { HOMEPAGE } from '../core/util.ts';

export type PlanName = 'pro' | 'agency' | 'report';

export interface ProductConfig {
  /** Dashboard Polar → Settings → General → Organization ID. */
  organizationId: string;
  /** Per ogni piano, l'ID del benefit "License Keys" (Dashboard Polar → Benefits). */
  benefits: Partial<Record<PlanName, string>>;
  buyUrl: string;
}

/**
 * Identificativi pubblici su Polar. NON sono segreti: servono a rifiutare le chiavi emesse da altre
 * organizzazioni o per altri prodotti. Li scrive `npm run configure`; finché organizationId è vuoto
 * l'attivazione è disabilitata.
 */
export const POLAR: ProductConfig = {
  organizationId: '',
  benefits: {},
  buyUrl: `${HOMEPAGE}/#pricing`,
};

export const PLAN_LABEL: Record<PlanName, string> = {
  pro: 'VibeWarden Pro',
  agency: 'VibeWarden Agency',
  report: 'VibeWarden Client Report',
};

export function isConfigured(product: ProductConfig): boolean {
  return product.organizationId !== '' && Object.values(product.benefits).some(Boolean);
}

/** Finché Polar non è configurato Pro non si può comprare: i messaggi rimandano alla lista d'attesa. */
export function proCallToAction(product: ProductConfig = POLAR): string {
  return isConfigured(product)
    ? tr(`Buy a licence: ${product.buyUrl}`, `Acquista una licenza: ${product.buyUrl}`)
    : tr(`VibeWarden Pro is coming soon: leave your email at ${product.buyUrl}`, `VibeWarden Pro è in arrivo: lascia la tua email su ${product.buyUrl}`);
}
