import { defineCollection, z } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        stage: z.enum(['seedling', 'budding', 'evergreen']).default('seedling'),
        appliesTo: z.string().optional(),
        verified: z.boolean().optional(),
        verifiedAt: z.coerce.date().optional(),
        risk: z.enum(['low', 'medium', 'high']).optional(),
        minutes: z.number().int().positive().optional(),
        status: z.enum(['evaluating', 'decided', 'superseded']).optional(),
        verdict: z.string().optional(),
        decidedAt: z.coerce.date().optional(),
      }),
    }),
  }),
};
