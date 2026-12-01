import { violationFailure } from './assert.mjs';
import { contractsEnabled, Contracted } from "./Contracted.mjs";
import { classNameOf } from './name.mjs';
import { featureKindOf } from './feature-kind.mjs';
import { assertAwaitableFeature, assertFeatureContractTarget } from './decorator.mjs';
import {
    alreadyReported, failureLog, isAwaitableArm, assertAwaitableArm, assertAwaitableNormalization,
    assertNormalizable, assertViolationFactory,
    assertUniqueArmName,
    describeArm, evaluateArm, evaluateArmAsync, inheritedArms, reportWeakeningArm, selectViolationFactory,
    type Admissibility, type ArmFailures, type ArmOptions, type ArmSubjects, type FailureLog,
} from './admissibility.mjs';
import type { StandardSchemaV1 } from './standard-schema.mjs';
import type { FeatureDecoratorContext } from './types.mjs';

/**
 * The fields a precondition predicate is called with.
 *
 * `self` is the instance and `args` is the invocation's argument list.
 *
 * `This` and `Args` are inferred from the member the decorator is applied to, so
 * a predicate that reads instance state needs no annotation:
 * `({ self, args }) => self._x > 0`. The inference comes from the decorator's
 * context type, which carries the class and the feature's signature; naming it
 * explicitly is only necessary where the runtime subject differs from that
 * signature.
 *
 * `self` is **not** `Readonly<This>`. `Readonly` maps over `keyof This`, which
 * covers only public members, so `Readonly<Cart>` has no `_balance` when
 * `_balance` is `protected` — the type would erase the fields contracts are
 * written against, and `protected` state is the documented convention. Purity is
 * enforced at runtime instead: every predicate receives a read-only view, so an
 * assignment throws rather than silently corrupting the instance the next
 * contract observes.
 */
export interface DemandsSubject<This, Args extends any[] = any[]> {
    readonly self: This;
    readonly args: Args;
}

/**
 * A precondition predicate.
 *
 * `args` is the argument list of the invocation, matching `EnsuresPredicate`,
 * so a predicate destructures it: `({ args: [x] }) => x > 0`.
 *
 * The type is generic over the argument tuple so the element types are inferred
 * from the predicate. Writing `({ args }) => args > 0` does not compile: `args`
 * is the array, not the first argument, and a predicate that compares against the
 * array passes only through coercion.
 *
 * It takes one object rather than a positional list, so a contract that supplies
 * a field the predicate does not read costs nothing where it is declared.
 */
export type DemandsPredicate<This extends Contracted, Args extends any[] = any[]> =
    (subject: DemandsSubject<This, Args>) => boolean;

/**
 * A precondition arm: a predicate, or a schema the argument tuple must satisfy.
 *
 * A predicate may answer with a promise, but only when the declaration sets
 * {@link ArmOptions.awaitPredicate} — the option is what makes the verdict
 * awaited rather than coerced, and the overload on `DemandsDecorator` refuses the
 * asynchronous form without it.
 *
 * A schema validates the **argument tuple**, which is the subject `@demands`
 * already describes, so a method with two parameters is written as
 * `z.tuple([A, B])`. Keeping one subject for both kinds of arm is what lets the
 * composition rule below be the same for both.
 *
 * The schema's `Input` is left unpinned (`unknown`) rather than constrained to
 * `any[]`, because every real provider declares a concrete input type and
 * `StandardSchemaV1` is invariant in it: pinning it here would reject a
 * `z.tuple([...])` whose input is `[number, number]`. The tuple shape is an
 * obligation on the declaration, checked at runtime by the schema itself.
 */
export type DemandsArm<This extends Contracted, Args extends any[] = any[]> =
    DemandsPredicate<This, Args>
    | ((subject: DemandsSubject<This, Args>) => boolean | Promise<boolean>)
    | StandardSchemaV1<unknown, any>;

/**
 * The `@demands` decorator.
 *
 * The two overloads are the opt-in. The first admits a synchronous verdict or a
 * schema, so an accidentally `async` predicate is a compile error there; the
 * second admits a promise and requires `awaitPredicate: true` to say so. Inference
 * of `self` and `args` comes from the decorated member either way, and an options
 * object built separately still matches the first overload.
 */
export type DemandsDecorator = {
    <This extends Contracted, Args extends any[]>(
        arm: DemandsPredicate<This, Args> | StandardSchemaV1<unknown, any>,
        options?: ArmOptions,
    ): (
        value: unknown,
        context: FeatureDecoratorContext<This, Args>
    ) => void;
    <This extends Contracted, Args extends any[]>(
        arm: DemandsArm<This, Args>,
        options: ArmOptions & { awaitPredicate: true },
    ): (
        value: unknown,
        context: FeatureDecoratorContext<This, Args>
    ) => void;
};

/** No class has declared an arm for the feature, so none is evaluated. */
const NO_GROUPS: readonly DemandsGroup[] = Object.freeze([]);

/**
 * A registered precondition arm, with the options it was declared with.
 *
 * A precondition composes in two directions at once, and the class that declared an
 * arm is what tells them apart:
 *
 * - **Within one class** the arms are ANDed. Several `@demands` on one method are
 *   clauses of one `require` assertion — "several clauses within a `require` block
 *   are ANDed together" — so every one of them must hold.
 * - **Across classes** the classes are ORed. A subtype may accept wider input than
 *   its supertype, so satisfying any one class's conjunction is enough; that is
 *   what makes a subclass arm a weakening rather than a restriction.
 *
 * The direction an arm composes in is not a field on the entry: it is decided by the
 * group the entry belongs to. {@link DemandsGroup} is one class's conjunction, a
 * feature's `demands` record is the list of those conjunctions, and the entry itself
 * carries only what the consumer declared.
 */
export interface RegisteredDemands {
    arm: DemandsArm<Contracted>;
    options?: ArmOptions;
}

/**
 * One class's clauses: a conjunction that is ORed with the other classes' clauses.
 *
 * This is the unit a precondition is built from. Every arm in one group must hold,
 * and one group admitting the call is enough, because the groups are the
 * alternatives a subtype adds. A feature with no arms has no groups, and one group
 * holding one arm is the ordinary case.
 */
export interface DemandsGroup {
    /** The arms this class declared, in evaluation order. Every one must hold. */
    readonly arms: readonly RegisteredDemands[];
}

/**
 * The tag issued to each decorating class.
 *
 * A class body's decorators must find *their own* group among the inherited ones, so
 * they need to tell "the group this class is building" from "a group an ancestor
 * wrote". A tag per class carries that identity. It is an opaque frozen token rather
 * than the class's metadata object so that nothing reaching a consumer reveals or
 * aliases the class's own record.
 *
 * Keyed on the metadata object because that is the value the compiler gives every
 * decorator in one class body, so it is shared within a class and distinct across
 * classes. A `WeakMap` so a class the caller drops is collectable.
 */
const groupOf = new WeakMap<object, object>();

/**
 * The tag for a decorating class, issuing one on first use.
 *
 * @param metadata - The decorating class's metadata object, which stands for the
 *   class within a decorator call.
 */
const groupTagFor = (metadata: object): object => {
    let tag = groupOf.get(metadata);

    if (tag === undefined) {
        tag = Object.freeze({});
        groupOf.set(metadata, tag);
    }

    return tag;
};

/**
 * The key a group's declaring class is tagged under.
 *
 * The tag is defined **non-enumerable**, so a spread or a `for…in` over the group —
 * which is how `metadata.mts` copies it to hand a consumer — carries the arms but
 * not this bookkeeping field. Nothing outside this module can read or forge it.
 */
const declaringGroup: unique symbol = Symbol('@demands group');

/** A group that remembers which class's decorator is building it. */
interface TaggedGroup extends DemandsGroup {
    readonly arms: RegisteredDemands[];
    readonly [declaringGroup]?: object;
}

/**
 * Appends a declared arm to its class's group, starting that group when the class
 * has not declared one yet.
 *
 * The groups are in evaluation order: inherited classes first, then this class. A
 * decorator appends to whichever group carries its own class's tag, or pushes a new
 * one — so several `@demands` on one method land in one conjunction, and each
 * subclass adds its own alternative rather than merging into an inherited group. A
 * group the decorator did not build carries no tag, so it can never equal this
 * class's tag and a new arm starts a fresh group rather than extending another
 * class's conjunction.
 *
 * The input is not mutated: it may be the record an ancestor class published.
 *
 * @param existing - The feature's groups as inherited and declared so far.
 * @param tag - This class's tag, from {@link groupTagFor}.
 * @param arm - The arm being registered.
 * @returns A new group list, with this class's group last.
 */
const withDemandsArm = (
    existing: readonly DemandsGroup[],
    tag: object,
    arm: RegisteredDemands,
): readonly DemandsGroup[] => {
    const groups = existing as readonly TaggedGroup[],
        last = groups[groups.length - 1];

    const current: TaggedGroup = {
        arms: [...(last?.[declaringGroup] === tag ? last.arms : []), arm],
    };

    Object.defineProperty(current, declaringGroup, {
        value: tag,
        enumerable: false,
        writable: false,
        configurable: false,
    });

    return last?.[declaringGroup] === tag
        ? [...groups.slice(0, -1), current]
        : [...groups, current];
};

export const demands: DemandsDecorator = (arm, options) => (feature, ctx) => {
    assertFeatureContractTarget('@demands', feature, ctx);
    assertAwaitableFeature('@demands', feature, ctx, options);
    assertAwaitableArm(arm, '@demands', options);
    assertNormalizable(arm, '@demands', options);
    assertViolationFactory('@demands', options);

    // Across classes the conjunctions are ORed, so a subclass arm reads as a
    // restriction and is not one: satisfying an inherited class's conjunction still
    // permits the call, however strict this class's conjunction is. The diagnostic
    // names that where the arm is written, which is the only point the author is
    // looking at it. An arm stacked in the *same* class is ANDed and does narrow,
    // which is why this consults only what was inherited.
    //
    // Reported once per feature: a class may carry several arms on one method, and
    // each decorator runs independently, so an unconditional report would print the
    // same message for each of them.
    //
    // The feature is `ctx.name`; the decorator's `value` parameter is the element,
    // so using it here would look the arms up under a function's source text. A
    // member decorator's context carries no class name — the class is not in scope
    // — so the label names the feature alone rather than inventing a class.
    if (!alreadyReported(ctx.metadata, ctx.name))
        reportWeakeningArm(
            '@demands',
            String(ctx.name),
            inheritedArms(ctx.metadata, ctx.name),
            options,
        );

    // The cast is the protocol's, not this contract's: `ctx.metadata` is
    // `DecoratorMetadataObject`, an open `Record<PropertyKey, unknown>`, so the
    // key this decorator writes has no static type until it is asserted. The
    // record's shape is asserted once here and read back through
    // `Contracted[Symbol.metadata]`, which is typed.
    //
    // The groups are stored, not a flat list, because the grouping is what the
    // runtime evaluates: `withDemandsArm` appends to this class's group or starts a
    // new one, so the stored record already is `(a1 ∧ a2) ∨ (b1 ∧ b2) …`.
    //
    // The record read here holds every arm the feature already evaluates — the
    // inherited conjunctions through the metadata prototype, and this class's own
    // from the decorators that ran before this one. That is the set a name must not
    // collide with, because a handler declared once on a base feature also receives
    // a subclass arm's failure.
    const registered = ((ctx.metadata as any)?.demands?.[ctx.name] ?? NO_GROUPS) as readonly DemandsGroup[];

    assertUniqueArmName(
        '@demands',
        String(ctx.name),
        registered.flatMap(entry => entry.arms),
        options,
    );

    const group = groupTagFor(ctx.metadata),
        groups = withDemandsArm(
            registered,
            group,
            { arm: arm as DemandsArm<Contracted>, options },
        );

    // Within one class the arms are ANDed, so two arms that both replace the
    // arguments would disagree about what the body receives. There is no correct
    // winner, so the declaration is refused where it is written — the same rule
    // `@ensures` applies to its normalizing arms, and for the same reason. Counting
    // only this class's group is what makes it the rule: an inherited normalizer and
    // this class's normalizer are alternatives in the OR, not a conjunction, and the
    // first group to admit the call decides the arguments.
    const normalizers = groups[groups.length - 1].arms.filter(entry => entry.options?.normalize);

    if (normalizers.length > 1)
        throw new TypeError(
            `@demands for ${String(ctx.name)} declares ${normalizers.length} normalizing arms in one class; `
            + 'at most one arm per class may normalize the arguments, because they would disagree about what '
            + 'the body receives.',
        );

    // A generator's arguments are fixed when the generator object is created, so an
    // awaited verdict settles after the body has been given its inputs. Both options
    // would then be declared and only one honoured, so the pair is refused for that
    // kind. The merged groups are what this answers about, because a class may declare
    // one option where an ancestor declared the other and neither decorator sees both.
    const kind = featureKindOf(feature as (...args: any[]) => unknown);

    assertAwaitableNormalization(
        '@demands',
        kind === 'generator' || kind === 'async-generator',
        groups.some(entry => entry.arms.some(isAwaitableArm)),
        groups.some(entry => entry.arms.some(registered => registered.options?.normalize)),
        String(ctx.name),
    );

    ctx.metadata.demands = {
        ...(ctx.metadata?.demands ?? {}),
        [ctx.name]: groups,
    };
}

/** What a precondition arm observes: the instance and the invocation's arguments. */
const demandsSubjects = (instance: Contracted, args: any[]): ArmSubjects => ({
    predicate: () => ({ self: instance, args }),
    schema: () => args,
});

/**
 * Folds one arm's verdict into a conjunction's running state.
 *
 * A conjunction admits the call only when **every** arm holds, so a rejected arm
 * marks the conjunction failed and the walk continues to the next arm rather than
 * leaving: a failure must name each clause that did not hold, not only the first.
 * A passing arm contributes its normalized value when it produced one; at most one
 * arm per class may normalize, so there is a single value for the conjunction to
 * agree on.
 *
 * Stated once because the synchronous and awaited walks must agree about it. They
 * cannot share the walk itself — one awaits each verdict — so the rule they share is
 * this fold, and each walk is a thin loop around it.
 *
 * @param failures - The composition's failure log.
 * @param index - The arm's position in the flattened evaluation order.
 * @param outcome - The arm's verdict.
 * @param state - The conjunction's running state, updated in place.
 */
const foldDemandsArm = (
    failures: FailureLog,
    index: number,
    outcome: Admissibility,
    state: { admitted: boolean, normalized: unknown },
): void => {
    if (!outcome.ok) {
        failures.record(index, outcome);
        state.admitted = false;

        return;
    }

    if (outcome.value !== undefined) state.normalized = outcome.value;
};

/**
 * Raises the failure for a precondition no class admitted.
 *
 * Every arm is reported, because a precondition is `(a1 ∧ a2) ∨ (b1 ∧ b2) …` and the
 * call is refused only when no class's conjunction held, so every arm that rejected
 * the call is one reason it could not proceed. The arms are flattened across the
 * groups for the report, which names each clause in evaluation order. A declared
 * factory decides the error; failing that, a thrown value is raised in place of the
 * `AssertionError`, so a typed error survives.
 */
function raiseDemandsFailure(
    groups: readonly DemandsGroup[],
    className: string,
    propertyKey: PropertyKey,
    failures: ArmFailures,
): never {
    const ds = groups.flatMap(group => group.arms);

    throw violationFailure(
        '@demands',
        className,
        String(propertyKey),
        ds.map(entry => entry.arm),
        failures,
        'A precondition was not satisfied, so the feature was not entered.',
        describeArm,
        selectViolationFactory(ds),
        ds.map(entry => entry.options?.name),
    );
}

/**
 * Evaluates the precondition for an invocation.
 *
 * The arms compose as `(a1 ∧ a2) ∨ (b1 ∧ b2) …`, one conjunction per declaring
 * class, which is the two rules Design by Contract states separately:
 *
 * - **Within one class the arms are ANDed.** Several `@demands` on one method are
 *   clauses of a single `require` assertion, so the call is admitted only when
 *   every one of them holds. A second arm narrows rather than widens.
 * - **Across classes the conjunctions are ORed.** A subtype may accept wider input
 *   than its supertype, so satisfying any one class's conjunction is enough: a
 *   subclass arm is a genuine weakening because its class can still reject what an
 *   inherited class admits, and an inherited class can still admit what the
 *   subclass rejects.
 *
 * A schema arm composes exactly like a predicate arm, because the rule belongs to
 * the contract rather than to the kind of arm.
 *
 * Every arm of a conjunction is evaluated even after one of them rejects, so a
 * failure names each clause that did not hold rather than only the first. The arms
 * of one class observe the arguments the call received; a normalizing arm replaces
 * the arguments the body gets once its conjunction admits the call, and at most one
 * arm per class may normalize, so the conjunction has one value to agree on.
 *
 * @param enabled - Whether the contracts are evaluated for this class. The lifecycle
 *   has already resolved the switch, so it passes its verdict rather than making this
 *   function walk the class chain a second time; a caller that reaches this function
 *   on its own omits it and the switch is resolved here.
 * @returns The arguments to use, which are the originals unless an admitting arm
 *   normalized them.
 */
export function assertDemands(
    instance: Contracted,
    propertyKey: PropertyKey,
    args: any[],
    enabled: boolean = contractsEnabled(instance.constructor),
): any[] {
    if (!enabled) return args;

    const Class = instance.constructor as typeof Contracted,
        groups = Class[Symbol.metadata]?.demands?.[propertyKey] ?? NO_GROUPS;

    if (groups.length === 0) return args;

    const label = () => `${classNameOf(Class)}.${String(propertyKey)}`,
        failures = failureLog(),
        // One subject for the whole call: every arm of every conjunction observes
        // the arguments the caller supplied. A normalizing arm does not replace
        // them mid-walk — the admitted conjunction's value is applied at the return
        // — so rebuilding this per arm would allocate two closures for nothing.
        subjects = demandsSubjects(instance, args);

    let index = 0;

    // One conjunction per declaring class, ORed together. The first conjunction
    // that holds admits the call; a rejected arm is recorded rather than returned
    // from, because a later class may still admit the call and a throw must not
    // make a legal weakening unreachable.
    for (const group of groups) {
        const state = { admitted: true, normalized: undefined as unknown };

        for (const { arm, options } of group.arms) {
            const at = index,
                result = evaluateArm(arm, subjects, '@demands', label, at, options);

            index++;

            foldDemandsArm(failures, at, result, state);
        }

        if (state.admitted)
            return state.normalized === undefined ? args : state.normalized as any[];
    }

    raiseDemandsFailure(groups, classNameOf(Class), propertyKey, failures.entries!);
}

/**
 * Whether any registered arm declared `awaitPredicate`.
 *
 * The asynchronous lifecycle asks this before choosing the awaited composition, so
 * a feature whose arms are all synchronous pays nothing for the capability: the
 * awaited form returns a promise from every call, which is one extra microtask the
 * caller would wait on for a verdict that was already decided synchronously.
 *
 * @param instance - The instance whose class holds the record.
 * @param propertyKey - The feature being invoked.
 * @internal
 * Exported only so the lifecycle in `Contracted.mts` can import it; `index.mts`
 * does not re-export it.
 */
export function demandsAwaitable(instance: Contracted, propertyKey: PropertyKey): boolean {
    const Class = instance.constructor as typeof Contracted,
        groups = Class[Symbol.metadata]?.demands?.[propertyKey] ?? NO_GROUPS;

    // An awaited arm in *any* class puts the whole feature on the awaited path. The
    // groups are walked in place rather than flattened first: the answer is a single
    // boolean, so there is no combined list worth building to reach it.
    for (const group of groups)
        if (group.arms.some(isAwaitableArm)) return true;

    return false;
}

/**
 * Evaluates the precondition for an invocation whose arms may answer with a promise.
 *
 * The composition is the same OR of ANDs as {@link assertDemands}: one conjunction
 * per declaring class, admitted when every one of its arms holds, and the call
 * admitted when any conjunction holds. Only the settlement differs, and it is
 * stated separately because the two boundaries differ: this one hands back a
 * promise, and a synchronous feature's precondition must be decided before its body
 * starts rather than in a microtask afterwards.
 *
 * A rejected predicate is a failed arm, exactly as a throwing one is, so it fails
 * its class's conjunction and a sibling conjunction may still admit the call. The
 * rejection is raised only when every conjunction has failed.
 */
export async function assertDemandsAsync(
    instance: Contracted,
    propertyKey: PropertyKey,
    args: any[],
    enabled: boolean = contractsEnabled(instance.constructor),
): Promise<any[]> {
    if (!enabled) return args;

    const Class = instance.constructor as typeof Contracted,
        groups = Class[Symbol.metadata]?.demands?.[propertyKey] ?? NO_GROUPS;

    if (groups.length === 0) return args;

    const label = () => `${classNameOf(Class)}.${String(propertyKey)}`,
        failures = failureLog(),
        // Hoisted for the same reason as the synchronous walk: `args` is fixed for
        // the call, so every arm observes the same subject.
        subjects = demandsSubjects(instance, args);

    let index = 0;

    for (const group of groups) {
        const state = { admitted: true, normalized: undefined as unknown };

        for (const { arm, options } of group.arms) {
            const at = index,
                result = await evaluateArmAsync(arm, subjects, '@demands', label, at, options);

            index++;

            foldDemandsArm(failures, at, result, state);
        }

        if (state.admitted)
            return state.normalized === undefined ? args : state.normalized as any[];
    }

    raiseDemandsFailure(groups, classNameOf(Class), propertyKey, failures.entries!);
}
