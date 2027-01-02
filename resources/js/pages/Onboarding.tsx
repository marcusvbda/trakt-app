import { Head, usePage } from '@inertiajs/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Sparkles } from 'lucide-react';
import { lazy, Suspense, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RequestError } from '@/components/form/RequestError';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useLogout } from '@/features/auth/useLogout';
import { keepCreatedDrawing } from '@/features/onboarding/createdDrawing';
import { initialEyes } from '@/features/maestro/eyePlacement';
import { MaestroStepSkeleton } from '@/features/onboarding/MaestroStepSkeleton';
import { OnboardingStage } from '@/features/onboarding/OnboardingStage';
import {
    dutiesFields,
    formErrors,
    maestroBody,
    maestroFields,
    workspaceBody,
    workspaceFields,
} from '@/features/onboarding/requests';
import {
    type Autonomy,
    dutiesSchema,
    type MaestroValues,
    maestroSchema,
    type TeamValues,
    type WorkspaceValues,
    workspaceSchema,
} from '@/features/onboarding/schemas';
import { SetupFrame, SignOutButton } from '@/features/onboarding/SetupFrame';
import { SetupProgress } from '@/features/onboarding/SetupProgress';
import { SetupStepper } from '@/features/onboarding/SetupStepper';
import { StepArrival } from '@/features/onboarding/StepArrival';
import { useCreateWorkspace } from '@/features/onboarding/useCreateWorkspace';
import { useWizardSteps } from '@/features/onboarding/useWizardSteps';
import { useWorkspaceLogo } from '@/features/onboarding/useWorkspaceLogo';
import { WorkspaceStep } from '@/features/onboarding/WorkspaceStep';
import { inviteEmailSchema } from '@/features/team/schemas';
import { defaultAccent, defaultEyeColor, useAccent } from '@/lib/accent';
import { clearClientState } from '@/lib/clearClientState';
import type { ApiError } from '@/lib/http';
import { firstName } from '@/lib/personName';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useValidatedForm } from '@/lib/useValidatedForm';
import { visit } from '@/lib/visit';
import type { SharedProps } from '@/types/page';

// Not part of the first load: each step after the first comes in a file of its own.
const loadMaestroStep = () => import('@/features/onboarding/MaestroStep');
const loadAutonomyStep = () => import('@/features/onboarding/AutonomyStep');
const loadYouStep = () => import('@/features/onboarding/YouStep');
const loadTeamStep = () => import('@/features/onboarding/TeamStep');
const StageMaestro = lazy(() =>
    import('@/features/onboarding/StageMaestro').then((loaded) => ({ default: loaded.StageMaestro })),
);
const MaestroStep = lazy(() => loadMaestroStep().then((loaded) => ({ default: loaded.MaestroStep })));
const AutonomyStep = lazy(() => loadAutonomyStep().then((loaded) => ({ default: loaded.AutonomyStep })));
const YouStep = lazy(() => loadYouStep().then((loaded) => ({ default: loaded.YouStep })));
const TeamStep = lazy(() => loadTeamStep().then((loaded) => ({ default: loaded.TeamStep })));

const steps = ['workspace', 'maestro', 'autonomy', 'you', 'team'] as const;

/** What the maestro comments on in the first step: the last thing answered. */
type Topic = 'name' | 'color' | 'about';

interface OnboardingProps {
    ownerEmail: string;
    /** Names this creation, so that sending the answers again makes no other workspace. */
    creationKey: string;
}

export default function Onboarding({ ownerEmail, creationKey }: OnboardingProps) {
    // Someone who works in another person's workspace, creating their own.
    const { workspace: current } = usePage<SharedProps & Record<string, unknown>>().props;
    const client = useQueryClient();
    const { t } = useTranslation();
    const formId = useId();
    const phone = useMediaQuery('(max-width: 767px)');
    const logout = useLogout();
    const create = useCreateWorkspace();

    const [initial] = useState(() => ({
        workspace: {
            name: '',
            color: defaultAccent,
            logoColor: null,
            logo: undefined,
            about: '',
        } as WorkspaceValues,
        maestro: {
            name: t('onboarding.maestro.defaultName'),
            shape: 'ball',
            eyeColor: defaultEyeColor,
            tone: 'light',
            own: null,
            eyes: initialEyes,
        } as MaestroValues,
        autonomy: 'medium' as Autonomy,
        duties: { responsibilities: '', participates_in_operation: true },
        team: { invitations: [], visibility: 'own' } as TeamValues,
        invite: { email: '' },
    }));
    const workspace = useValidatedForm(workspaceSchema, initial.workspace);
    // Here, so that the image chosen outlives the step it was chosen on.
    const logo = useWorkspaceLogo(workspace.values, null, workspace.set);
    const maestro = useValidatedForm(maestroSchema, initial.maestro);
    const duties = useValidatedForm(dutiesSchema, initial.duties);
    const invite = useValidatedForm(inviteEmailSchema, initial.invite);
    const [autonomy, setAutonomy] = useState(initial.autonomy);
    const [team, setTeam] = useState(initial.team);
    const [teamErrors, setTeamErrors] = useState<Partial<Record<string, string>>>({});
    const [topic, setTopic] = useState<Topic>('name');
    const dirty =
        JSON.stringify([workspace.values, maestro.values, autonomy, duties.values, team, invite.values]) !==
        JSON.stringify(Object.values(initial));
    // Once sent, the answers stay as they are until the server says otherwise.
    const creating = create.status !== 'idle';
    const wizard = useWizardSteps(dirty, creating);
    useAccent(workspace.values.color);

    const step = steps[wizard.step];

    // Fetched while the first step is being filled, so that moving on does not wait.
    useEffect(() => {
        void loadMaestroStep();
        void loadAutonomyStep();
        void loadYouStep();
        void loadTeamStep();
    }, []);

    // The heading of a new screen takes the focus, but not the first one shown.
    const heading = useRef<HTMLHeadingElement>(null);
    const screen = creating ? 'creation' : step;
    const shown = useRef<string>(screen);
    useEffect(() => {
        if (shown.current !== screen) {
            shown.current = screen;
            heading.current?.focus();
        }
    }, [screen]);

    const maestroName = maestro.values.name.trim() || t('onboarding.maestro.defaultName');
    const workspaceName = workspace.values.name.trim();

    const workspaceLine = () => {
        if (topic === 'color') {
            return t('onboarding.workspace.say.color');
        }
        if (topic === 'about' && workspace.values.about.trim().length > 40) {
            return t('onboarding.workspace.say.about');
        }
        const characters = Array.from(workspaceName);

        return characters.length > 1
            ? t('onboarding.workspace.say.named', {
                  name: characters.length > 32 ? `${characters.slice(0, 31).join('')}…` : workspaceName,
              })
            : t('onboarding.workspace.say.hello', { name: maestroName });
    };

    const line = () => {
        if (step === 'maestro') {
            return t(`onboarding.maestro.tones.${maestro.values.tone}.say`);
        }
        if (step === 'autonomy') {
            return t(`onboarding.autonomy.levels.${autonomy}.say`);
        }
        if (step === 'you') {
            if (!duties.values.participates_in_operation) {
                return t('onboarding.you.say.off');
            }

            return t(duties.values.responsibilities.trim() ? 'onboarding.you.say.told' : 'onboarding.you.say.empty');
        }
        if (step === 'team') {
            const last = team.invitations.at(-1);
            if (!last) {
                return t('onboarding.team.say.empty');
            }
            const person = firstName(last.name);

            return last.role === 'admin'
                ? t('onboarding.team.say.addedAdministrator', { person })
                : t('onboarding.team.say.added', { person, position: last.position });
        }

        return workspaceLine();
    };

    /** Shows the server's errors on the earliest step that has one. */
    const showRefusal = ({ failure }: ApiError) => {
        if (failure.kind !== 'validation') {
            return;
        }
        const inWorkspace = formErrors(failure.fields, workspaceFields);
        const inMaestro = formErrors(failure.fields, maestroFields);
        const inDuties = formErrors(failure.fields, dutiesFields);
        const onTeam = Object.keys(failure.fields).some((field) => field.split('.')[0] === 'invitations');
        const shown =
            Object.keys({ ...inWorkspace, ...inMaestro, ...inDuties }).length > 0 || onTeam || failure.fields.autonomy;
        // No step has the field: the failure stays on the screen instead of returning without a word.
        if (!shown) {
            return;
        }
        workspace.fail(inWorkspace);
        maestro.fail(inMaestro);
        duties.fail(inDuties);
        setTeamErrors({ ...failure.fields, team: failure.fields.invitations });
        create.reset();

        if (Object.keys(inWorkspace).length > 0) {
            wizard.back(steps.indexOf('workspace'));
        } else if (Object.keys(inMaestro).length > 0) {
            wizard.back(steps.indexOf('maestro'));
        } else if (failure.fields.autonomy) {
            wizard.back(steps.indexOf('autonomy'));
        } else if (Object.keys(inDuties).length > 0) {
            wizard.back(steps.indexOf('you'));
        }
    };

    const send = (answers: TeamValues) => {
        const about = workspaceSchema.safeParse(workspace.values);
        const character = maestroSchema.safeParse(maestro.values);
        const own = dutiesSchema.safeParse(duties.values);
        // Only reachable through the browser's "forward", after emptying a field.
        if (!about.success || !character.success || !own.success) {
            wizard.back(steps.indexOf(!about.success ? 'workspace' : !character.success ? 'maestro' : 'you'));

            return;
        }
        setTeamErrors({});
        create.mutate(
            {
                ...workspaceBody(about.data),
                ...maestroBody(character.data),
                creation_key: creationKey,
                autonomy,
                ...own.data,
                visibility: answers.visibility,
                invitations: answers.invitations,
            },
            {
                onSuccess: async () => {
                    await wizard.finish();
                    await clearClientState(client);
                    keepCreatedDrawing(client, maestro.values);
                    await visit('/onboarding/ready');
                },
                onError: showRefusal,
            },
        );
    };

    const finishTeam = () => {
        if (invite.values.email.trim()) {
            invite.fail({ email: t('onboarding.team.pending') });
        } else if (team.invitations.length === 0) {
            setTeamErrors({ team: t('onboarding.team.nobody') });
        } else {
            send(team);
        }
    };

    /** Goes on without inviting anyone, whatever the step holds: an address left in the field, or an error. */
    const skipTeam = () => {
        invite.reset();
        send({ ...team, invitations: [] });
    };

    const retry = () => send(team);

    const signOut = () => {
        wizard.release();
        logout.mutate(undefined, { onError: wizard.rearm });
    };

    const leave = () => {
        wizard.release();
        void visit('/');
    };

    const advance = (form: { validate: (element: HTMLFormElement) => boolean }) => {
        return (event: SyntheticEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (form.validate(event.currentTarget)) {
                wizard.next();
            }
        };
    };

    const title = t(`onboarding.${step}.title`, { name: maestroName });

    return (
        <>
            <Head title={creating ? t('onboarding.creation.title') : title} />
            <SetupFrame
                navigation={<SetupStepper current={wizard.step} onSelect={creating ? undefined : wizard.back} />}
                actions={
                    <>
                        {current && (
                            <Button
                                variant="ghost"
                                disabled={logout.isPending || create.isPending || create.isSuccess}
                                onClick={() => !wizard.ask('workspace') && leave()}
                            >
                                <ArrowLeft aria-hidden className="size-4" />
                                <span className="max-xl:sr-only">{t('settings.back')}</span>
                            </Button>
                        )}
                        <SignOutButton
                            loading={logout.isPending && wizard.leaving === null}
                            disabled={logout.isPending || create.isPending || create.isSuccess}
                            onClick={() => !wizard.ask('signOut') && signOut()}
                        />
                    </>
                }
                footer={
                    creating ? (
                        create.isError && (
                            <div className="ml-auto flex gap-3 max-md:w-full">
                                <Button variant="secondary" className="max-md:flex-1" onClick={() => create.reset()}>
                                    {t('onboarding.back')}
                                </Button>
                                <Button className="min-w-37 max-md:flex-1" onClick={retry}>
                                    {t('onboarding.creation.retry')}
                                </Button>
                            </div>
                        )
                    ) : (
                        <>
                            <p className="flex items-center gap-3 text-sm text-muted">
                                <Sparkles
                                    aria-hidden
                                    className="size-8.5 shrink-0 rounded-full border border-brand/45 bg-brand/5 p-2 text-brand"
                                />
                                {t('onboarding.reassurance')}
                            </p>
                            <div className="flex shrink-0 gap-3">
                                {wizard.step > 0 && (
                                    <Button variant="secondary" className="max-md:flex-1" onClick={() => wizard.back()}>
                                        {t('onboarding.back')}
                                    </Button>
                                )}
                                {step === 'team' && team.invitations.length === 0 && (
                                    <Button variant="ghost" className="max-md:flex-1" onClick={skipTeam}>
                                        {t('onboarding.team.skip')}
                                    </Button>
                                )}
                                {/* Keyed, so that the click that advances does not reach the button that replaces it. */}
                                <Button key={step} type="submit" form={formId} className="min-w-37 max-md:flex-1">
                                    {t('onboarding.continue')}
                                    <ArrowRight aria-hidden className="size-4" />
                                </Button>
                            </div>
                        </>
                    )
                }
            >
                {creating ? (
                    <SetupProgress
                        heading={heading}
                        title={t(create.isError ? 'onboarding.creation.failed' : 'onboarding.creation.title')}
                        character={
                            <div aria-hidden className="maestro-stage" data-step="team">
                                <Suspense>
                                    <StageMaestro
                                        accent={workspace.values.color}
                                        maestro={maestro.values}
                                        mood="conducting"
                                        conducts
                                    />
                                </Suspense>
                            </div>
                        }
                        lines={
                            create.isError
                                ? []
                                : [
                                      { id: 'workspace', label: t('onboarding.creation.workspace'), state: 'active' },
                                      {
                                          id: 'maestro',
                                          label: t('onboarding.creation.maestro', { name: maestroName }),
                                          state: 'waiting',
                                      },
                                      ...(team.invitations.length > 0
                                          ? [
                                                {
                                                    id: 'invitations',
                                                    label: t('onboarding.creation.invitations', {
                                                        done: 0,
                                                        total: team.invitations.length,
                                                    }),
                                                    state: 'waiting' as const,
                                                },
                                            ]
                                          : []),
                                  ]
                        }
                    >
                        <div className="max-w-md text-left">
                            <RequestError error={create.error} />
                        </div>
                    </SetupProgress>
                ) : (
                    <main className="onboarding-panel">
                        <section className="onboarding-lead">
                            <StepArrival step={step} direction={wizard.direction}>
                                <h1
                                    ref={heading}
                                    tabIndex={-1}
                                    className="relative z-10 text-[1.75rem] leading-tight font-medium text-balance outline-none"
                                >
                                    {title}
                                </h1>
                                <p className="relative z-10 mt-2 max-w-[46ch] font-[350] text-muted">
                                    {t(`onboarding.${step}.description`, { name: maestroName })}
                                </p>
                            </StepArrival>
                            {/* As on the sign-in, phones go straight to the form. Later steps keep him: he is the preview. */}
                            {!(phone && step === 'workspace') && (
                                <OnboardingStage
                                    step={step}
                                    accent={workspace.values.color}
                                    maestro={maestro.values}
                                    onEyes={(eyes) => maestro.set('eyes', eyes)}
                                    name={maestroName}
                                    line={line()}
                                />
                            )}
                        </section>

                        <div className="onboarding-form">
                            <RequestError error={logout.error} />
                            <StepArrival step={step} direction={wizard.direction} delay={0.06}>
                                {step === 'workspace' && (
                                    <WorkspaceStep
                                        id={formId}
                                        values={workspace.values}
                                        errors={workspace.errors}
                                        logo={logo.picture}
                                        onChange={(field, value) => {
                                            logo.change(field, value);
                                            // The maestro has nothing to say of the logo's color.
                                            if (field !== 'logoColor') {
                                                setTopic(field);
                                            }
                                        }}
                                        onBlur={workspace.validateField}
                                        onSubmit={advance(workspace)}
                                    />
                                )}
                                <Suspense fallback={<MaestroStepSkeleton />}>
                                    {step === 'maestro' && (
                                        <MaestroStep
                                            id={formId}
                                            values={maestro.values}
                                            errors={maestro.errors}
                                            onChange={maestro.set}
                                            onBlur={maestro.validateField}
                                            onSubmit={advance(maestro)}
                                        />
                                    )}
                                    {step === 'autonomy' && (
                                        <AutonomyStep
                                            id={formId}
                                            value={autonomy}
                                            name={maestroName}
                                            onChange={setAutonomy}
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                wizard.next();
                                            }}
                                        />
                                    )}
                                    {step === 'you' && (
                                        <YouStep
                                            id={formId}
                                            values={duties.values}
                                            errors={duties.errors}
                                            maestroName={maestroName}
                                            onChange={duties.set}
                                            onSubmit={advance(duties)}
                                        />
                                    )}
                                    {step === 'team' && (
                                        <TeamStep
                                            id={formId}
                                            values={team}
                                            onChange={(next) => {
                                                setTeam(next);
                                                setTeamErrors({});
                                            }}
                                            email={invite}
                                            errors={teamErrors}
                                            ownerEmail={ownerEmail}
                                            maestroName={maestroName}
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                finishTeam();
                                            }}
                                        />
                                    )}
                                </Suspense>
                            </StepArrival>
                        </div>
                    </main>
                )}
            </SetupFrame>

            <Dialog
                open={wizard.leaving !== null}
                onClose={wizard.stay}
                title={t('onboarding.leave.title')}
                description={t('onboarding.leave.description')}
                closeLabel={t('onboarding.leave.stay')}
                footer={
                    <>
                        <Button variant="secondary" disabled={logout.isPending} onClick={wizard.stay}>
                            {t('onboarding.leave.stay')}
                        </Button>
                        <Button
                            loading={logout.isPending}
                            onClick={() => {
                                if (wizard.leaving === 'signOut') {
                                    signOut();
                                } else if (wizard.leaving === 'workspace') {
                                    leave();
                                } else {
                                    wizard.exit(() => {
                                        workspace.reset();
                                        maestro.reset();
                                        duties.reset();
                                        invite.reset();
                                        setAutonomy(initial.autonomy);
                                        setTeam(initial.team);
                                    });
                                }
                            }}
                        >
                            {t('onboarding.leave.confirm')}
                        </Button>
                    </>
                }
            />
        </>
    );
}
