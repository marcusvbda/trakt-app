import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as z from 'zod/mini';
import { RequestError } from '@/components/form/RequestError';
import { AmountField } from '@/components/ui/AmountField';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { Stage } from '@/features/meeting/meeting';
import type { MeetingRequests } from '@/features/meeting/requests';

/** The same limit as the server's, in workdays. */
const maxDays = 260;

const daysSchema = z.record(z.string(), z.number().check(z.int(), z.minimum(1), z.maximum(maxDays)));

interface StagesDialogProps {
    stages: Stage[];
    estimate: MeetingRequests['estimate'];
    onClose: () => void;
}

/** How long each stage takes. They are the maestro's estimates until the person corrects one. */
export function StagesDialog({ stages, estimate, onClose }: StagesDialogProps) {
    const { t } = useTranslation();
    const [days, setDays] = useState<Record<string, number | undefined>>({});
    const changed = stages.filter((stage) => stage.key in days && days[stage.key] !== stage.days);
    const parsed = daysSchema.safeParse(Object.fromEntries(changed.map((stage) => [stage.key, days[stage.key]])));

    return (
        <Dialog
            open
            onClose={onClose}
            title={t('meeting.stages.title')}
            description={t('meeting.stages.description')}
            closeLabel={t('meeting.stages.close')}
            className="max-w-lg"
            footer={
                <>
                    <Button variant="secondary" disabled={estimate.isPending} onClick={onClose}>
                        {t('meeting.stages.cancel')}
                    </Button>
                    <Button
                        type="submit"
                        form="stages"
                        loading={estimate.isPending}
                        disabled={changed.length === 0 || !parsed.success}
                    >
                        {t('meeting.stages.save')}
                    </Button>
                </>
            }
        >
            <form
                id="stages"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (parsed.success && changed.length > 0 && !estimate.isPending) {
                        estimate.mutate(parsed.data, { onSuccess: onClose });
                    }
                }}
            >
                <ul className="stages">
                    {stages.map((stage) => (
                        <li key={stage.key}>
                            <p>
                                {stage.name}
                                <span>{t(stage.corrected ? 'meeting.stages.yours' : 'meeting.stages.guess')}</span>
                            </p>
                            <AmountField
                                label={stage.name}
                                unit={t('meeting.stages.unit')}
                                value={stage.key in days ? days[stage.key] : stage.days}
                                min={1}
                                max={maxDays}
                                disabled={estimate.isPending}
                                onChange={(value) => setDays({ ...days, [stage.key]: value })}
                            />
                        </li>
                    ))}
                </ul>
                <RequestError error={estimate.error} />
            </form>
        </Dialog>
    );
}
