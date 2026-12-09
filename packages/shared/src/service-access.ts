import { z } from 'zod';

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
export const communityAdminSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('configure'), policy: servicePolicySchema }).strict(),
  z.object({ do: z.literal('setCalls'), enabled: z.boolean() }).strict(),
  z.object({ do: z.literal('createRoom') }).strict(),
]);
