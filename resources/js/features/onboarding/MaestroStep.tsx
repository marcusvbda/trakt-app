import { lazy, Suspense, type SyntheticEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ColorPicker } from '@/components/ui/ColorPicker';
import { FieldGroup } from '@/components/ui/FieldGroup';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { eyeColors } from '@/features/onboarding/palette';
import { type MaestroValues, toneNames } from '@/features/onboarding/schemas';
import { ShapePicker } from '@/features/onboarding/ShapePicker';

// Only a drawing has them, and the default is the ball.
const EyeControls = lazy(() =>
    import('@/features/onboarding/EyeControls').then((loaded) => ({ default: loaded.EyeControls })),
);
// Loaded when asked for: few people bring a mascot of their own.
const CustomShapeDialog = lazy(() =>
    import('@/features/onboarding/CustomShapeDialog').then((loaded) => ({ default: loaded.CustomShapeDialog })),
);

interface MaestroStepProps {
    id: string;
    values: MaestroValues;
    errors: Partial<Record<string, string>>;
    onChange: <Field extends keyof MaestroValues>(field: Field, value: MaestroValues[Field]) => void;
    onBlur: (field: keyof MaestroValues) => void;
    onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

export function MaestroStep({ id, values, errors, onChange, onBlur, onSubmit }: MaestroStepProps) {
    const { t } = useTranslation();
    const [uploading, setUploading] = useState(false);
    // The default ball keeps its eyes where they are.
    const adjustable = values.shape === 'ball' ? null : values.shape;

    return (
        <form id={id} noValidate onSubmit={onSubmit}>
            <FormField label={t('onboarding.maestro.name')} error={errors.name}>
                <Input
                    name="name"
                    autoComplete="off"
                    placeholder={t('onboarding.maestro.defaultName')}
                    value={values.name}
                    onChange={(event) => onChange('name', event.target.value)}
                    onBlur={() => onBlur('name')}
                />
            </FormField>
            <FieldGroup
                label={t('onboarding.maestro.shape')}
                hint={t('onboarding.maestro.shapeHint')}
                error={errors.shape}
            >
                {(aria) => (
                    <ShapePicker
                        {...aria}
                        values={values}
                        onChange={(shape) => onChange('shape', shape)}
                        onUpload={() => setUploading(true)}
                    />
                )}
            </FieldGroup>
            {adjustable && (
                <FieldGroup label={t('onboarding.maestro.eyes.label')} hint={t('onboarding.maestro.eyes.hint')}>
                    {(aria) => (
                        <div role="group" {...aria}>
                            <Suspense fallback={<div className="h-23" />}>
                                <EyeControls
                                    eyes={values.eyes[adjustable]}
                                    onChange={(eyes) => onChange('eyes', { ...values.eyes, [adjustable]: eyes })}
                                />
                            </Suspense>
                        </div>
                    )}
                </FieldGroup>
            )}
            <FieldGroup label={t('onboarding.maestro.eyeColor')} error={errors.eyeColor}>
                {(aria) => (
                    <ColorPicker
                        {...aria}
                        options={eyeColors.map(({ id: color, value }) => ({
                            value,
                            label: t(`onboarding.colors.${color}`),
                        }))}
                        customLabel={t('onboarding.colors.customEyes')}
                        value={values.eyeColor}
                        onChange={(value) => onChange('eyeColor', value)}
                    />
                )}
            </FieldGroup>
            <FieldGroup label={t('onboarding.maestro.tone')} hint={t(`onboarding.maestro.tones.${values.tone}.hint`)}>
                {(aria) => (
                    <SegmentedControl
                        {...aria}
                        options={toneNames.map((tone) => ({
                            value: tone,
                            label: t(`onboarding.maestro.tones.${tone}.label`),
                        }))}
                        value={values.tone}
                        onChange={(tone) => onChange('tone', tone)}
                    />
                )}
            </FieldGroup>
            {uploading && (
                <Suspense fallback={null}>
                    <CustomShapeDialog
                        initial={values.own}
                        eyes={values.eyes.own}
                        eyeColor={values.eyeColor}
                        onClose={() => setUploading(false)}
                        onUse={(own, eyes) => {
                            onChange('eyes', { ...values.eyes, own: eyes });
                            onChange('own', own);
                            onChange('shape', 'own');
                            setUploading(false);
                        }}
                    />
                </Suspense>
            )}
        </form>
    );
}
