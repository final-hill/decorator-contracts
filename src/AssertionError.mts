import type { StandardSchemaV1 } from './standard-schema.mjs';

/**
 * The contract kinds that can raise an {@link AssertionError}.
 */
export type ContractKind = '@invariant' | '@demands' | '@ensures';

/**
 * One failing arm of a contract, identified without reading its source text.
 *
 * The three fields travel together because they answer one question — *which arm
 * was this?* — and a consumer that has to zip parallel arrays by position is
 * back to the correlation the name exists to remove.
 */
export interface FailedArm {
    /** The arm's position in the contract's composition list. */
    index: number;
    /**
     * The name the arm was declared with, absent when it declared none.
     *
     * Unique among the arms a feature evaluates, so a handler can branch on it
     * without matching the predicate's source text, which a build may rewrite,
     * or the schema's description, which two providers can share.
     */
    name?: string;
    /** The arm's description, the same text {@link ContractViolation.predicates} carries. */
    predicate: string;
}

/**
 * Structured description of a failed contract.
 *
 * Attached to {@link AssertionError} so that callers — including integration
 * layers such as a schema adapter — can react to a specific violation without
 * parsing the message.
 */
export interface ContractViolation {
    /** Which contract failed. */
    contract: ContractKind;
    /**
     * The class the contract belongs to.
     *
     * This is the class's declared `contractName` when it has one, and the
     * constructor's name otherwise — which is the build's output rather than the
     * author's declaration, and degrades under minification. Declare a name for a
     * `className` that survives a production build.
     */
    className: string;
    /** The feature the contract belongs to, absent for `@invariant`. */
    feature?: string;
    /**
     * The indices, within the contract's composition list, that failed.
     *
     * `@demands` composes as an OR of ANDs, so a failure lists every arm that
     * rejected the call — any class conjunction could have admitted it. `@ensures`
     * and `@invariant` are AND-composed, so a failure lists only the arms that broke.
     */
    failedIndices: number[];
    /**
     * The indices of the arms that failed by throwing, in evaluation order.
     *
     * Absent when every failing arm reported a verdict. An arm that throws is a
     * failed arm, so it also appears in {@link ContractViolation.failedIndices};
     * this field separates the arms that threw from the arms that returned
     * `false`, which is how a deliberate throw is told apart from a predicate bug.
     */
    thrownIndices?: number[];
    /**
     * Descriptions of the values thrown by the failing arms, aligned with
     * `thrownIndices`.
     *
     * These are strings rather than the values themselves. The rest of this record
     * is plain data, and a violation is logged, retained, and serialised; holding a
     * reference to the consumer's error would keep it alive and could make the
     * record unserialisable. The value the contract re-raised is the error the
     * caller caught, which is where they read it.
     */
    thrown?: string[];
    /** The source text of the failing arms, aligned with `failedIndices`. */
    predicates: string[];
    /**
     * The failing arms, each with the name it was declared under.
     *
     * The library populates it on every failure it raises. It is optional so that a
     * violation a consumer assembles by hand — the docs present the shape, and an
     * `onViolation` factory is handed one — still satisfies the type, which is what
     * keeps this field additive.
     *
     * Each entry carries its `index`, so a consumer reads an arm's position from the
     * entry rather than relying on the entry's place in this array. This is the field
     * to branch on when a handler must tell one arm from another: `failedIndices` are
     * positions into a composition list the handler does not receive, and
     * `predicates` is text a build may rewrite.
     */
    failedArms?: FailedArm[];
    /**
     * The `issues` reported by failing schema arms, in the order they were
     * raised. Absent when the failure came only from predicate arms, so a caller
     * can distinguish "a schema rejected this" from "a predicate returned
     * false".
     */
    issues?: ReadonlyArray<StandardSchemaV1.Issue>;
}

/**
 * An `AssertionError` represents a failed assertion with an associated message.
 *
 * When the failure came from a contract, {@link AssertionError.violation}
 * describes it structurally.
 */
export class AssertionError extends Error {
    /**
     * Set explicitly rather than relying on the class name.
     *
     * Bundlers rename classes, so the published build would otherwise expose a
     * mangled name such as `t` to consumers.
     */
    override name = 'AssertionError';

    /** Structured description of the failure, when it came from a contract. */
    readonly violation?: ContractViolation;

    constructor(message?: string, violation?: ContractViolation) {
        super(message);
        this.violation = violation;
    }
}
