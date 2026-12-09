import { z } from 'zod';

export const ACCESS_HEADER = 'X-WatchSesh-Access';
export const ACCESS_PROTOCOL = 'watchsesh-access.';
/** An issued pass, or a short code the owner named (letters, digits and dashes). */
export const testerPassSchema = z
  .string()
  .regex(/^(?:wsb_[A-Za-z0-9_-]{43}|[A-Za-z0-9][A-Za-z0-9-]{2,30}[A-Za-z0-9])$/);
/** Issued passes are exact; owner-named codes ignore letter case. */
export function testerPassKey(pass: string): string {
  return pass.startsWith('wsb_') ? pass : 'code:' + pass.toLowerCase();
}
export const servicePolicySchema = z
  .object({
    mode: z.enum(['private', 'maintenance', 'public']),
    callsEnabled: z.boolean(),
  })
  .strict();
export type ServicePolicy = z.output<typeof servicePolicySchema>;
export const PRIVATE_POLICY: ServicePolicy = {
  mode: 'private',
  callsEnabled: true,
};
export const accessStatusSchema = z.object({
  mode: z.enum(['private', 'maintenance', 'public']),
  callsEnabled: z.boolean(),
  allowed: z.boolean(),
});
export type AccessStatus = z.output<typeof accessStatusSchema>;
export const serviceAdminSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('configure'), policy: servicePolicySchema }).strict(),
  z
    .object({
      do: z.literal('issue'),
      label: z.string().trim().min(1).max(48),
      days: z.number().int().min(1).max(90),
    })
    .strict(),
  z.object({ do: z.literal('revoke'), id: z.string().uuid() }).strict(),
]);
export const communityAdminSchema = serviceAdminSchema.or(
  z.object({ do: z.literal('setCalls'), enabled: z.boolean() }).strict(),
);

/** Credentials travel in headers, never invite links or request URLs. */
export function accessProtocols(pass: string | null): string[] {
  return pass && testerPassSchema.safeParse(pass).success ? [ACCESS_PROTOCOL + pass] : [];
}
