import type { Usage } from '@/features/usage/usage';

/** A month as the server sends it, whose kinds add up to its percent. */
export const monthUsage = (changes: Partial<Usage> = {}): Usage => ({
    state: 'within',
    start: '2027-01-01',
    renews: '2027-02-01',
    percent: 42,
    kinds: [
        { kind: 'meetings', percent: 23 },
        { kind: 'plans', percent: 14 },
        { kind: 'dictations', percent: 5 },
    ],
    ...changes,
});
