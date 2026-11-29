import { describe, test } from 'node:test';
import nodeAssert from 'node:assert/strict';
import {
    Contracted, demands, getContractMetadata, invariant, type DemandsSubject,
} from '@final-hill/decorator-contracts';

/**
 * A contract is the obligation of the **invocation** a caller made, not a property
 * that travels with the body. Only the invoked feature's arm runs, and its body is
 * the whole transitive closure of the call, so a requirement on a member the
 * closure reaches is never evaluated.
 *
 * These tests read that consequence at both ends. A requirement narrower than the
 * verb above it is silently skipped on every edge inside the class, and the two
 * shapes that do hold fail closed: state the body left invalid is rejected by the
 * exit invariant, and a guard in the body is reached whatever the caller did.
 */

/**
 * How many times the member's arm was evaluated.
 *
 * Module-scoped rather than a field, because a predicate cannot assign to the
 * instance: `self` is the read-only view, and a write there is a `TypeError`.
 */
let detailArmRuns = 0;

/** An argument limit on the verb, and a narrower one on the member it reaches. */
class Report extends Contracted {
    public _detailRuns = 0;

    @demands(({ args: [rows] }) => rows <= 100)
    summarize(rows: number): number { return this.detail(rows); }

    @demands(({ args: [rows] }) => rows <= 100)
    preview(rows: number): number { return this.detail(rows); }

    /** Reads another instance's contracted member, which crosses its proxy. */
    @demands(({ args: [, rows] }) => rows <= 100)
    summarizePeer(peer: Report, rows: number): number { return peer.detail(rows); }

    /** A narrower requirement on a member the closure reaches. */
    @demands(({ args: [rows] }) => { detailArmRuns++; return rows <= 10; })
    detail(rows: number): number {
        this._detailRuns++;
        return rows * 2;
    }
}

describe('A requirement narrower than the verb above it is never evaluated', () => {
    test('the verb admits an argument the member would reject, and its arm is skipped', () => {
        const report = Report.new() as any;

        report._detailRuns = 0;
        detailArmRuns = 0;

        // The call the class makes is `summarize(50)`, whose own arm permits it.
        // Nothing observes that the body then reaches a member limited to ten: the
        // body runs, and the arm that would have refused it is not called at all.
        nodeAssert.strictEqual(report.summarize(50), 100);
        nodeAssert.strictEqual(report._detailRuns, 1, 'the narrower member ran under a wider caller');
        nodeAssert.strictEqual(detailArmRuns, 0, 'the narrower arm was not evaluated');
    });

    test('the same member refuses the same argument through a proxy', () => {
        const report = Report.new() as any;

        detailArmRuns = 0;

        // Neither the name nor the argument decides; the reference does. From
        // outside, `detail` is reached through the proxy, so its arm runs.
        nodeAssert.throws(() => report.detail(50), /@demands failed/);
        nodeAssert.strictEqual(detailArmRuns, 1);
    });

    test('the arm is registered, so a structural test sees a declaration that does nothing', () => {
        // This is the trap: the declaration is visible, and reading it suggests the
        // narrower limit is in force.
        nodeAssert.deepStrictEqual(
            Object.keys(getContractMetadata(Report).demands).sort(),
            ['detail', 'preview', 'summarize', 'summarizePeer'],
        );
    });

    test('the verb\'s own arm runs and the member\'s does not', () => {
        const report = Report.new() as any;

        report._detailRuns = 0;
        detailArmRuns = 0;

        // `preview`'s arm ran (it is the boundary); `detail`'s did not, even on an
        // edge whose argument both arms would accept.
        nodeAssert.strictEqual(report.preview(5), 10);
        nodeAssert.strictEqual(report._detailRuns, 1);
        nodeAssert.strictEqual(detailArmRuns, 0);
    });

    test('a peer reference evaluates the arm the internal call skips', () => {
        const caller = Report.new() as any,
            peer = Report.new() as any;

        detailArmRuns = 0;

        // The reference names the peer's proxy, so the arm runs against it.
        nodeAssert.throws(() => caller.summarizePeer(peer, 50), /@demands failed/);
        nodeAssert.strictEqual(peer._detailRuns, 0);
        nodeAssert.strictEqual(detailArmRuns, 1);
    });
});

/**
 * The contracts that bracket a body.
 *
 * The caller's own `@ensures` and the invariant are both evaluated around the
 * invocation rather than the call, so a state an internal call produced is
 * rejected on exit however the body reached it.
 */
describe('An invariant over the state the body produced catches what the call skipped', () => {
    @invariant(({ self }) => self._pending <= self._limit)
    class Buffer extends Contracted {
        public _limit = 10;
        public _pending = 0;

        @demands(({ args: [n] }: DemandsSubject<Buffer, [number]>) => n > 0)
        write(n: number): void { this.append(n); }

        /** Undecorated: the invariant bounds whatever it leaves behind. */
        append(n: number): void { this._pending += n; }
    }

    test('the entry check passes and the exit check rejects what the body reached', () => {
        const buffer = Buffer.new() as any;

        buffer.write(6);

        // The entry arm says only that the argument is positive, so both calls are
        // permitted; the second reaches twelve, and the invariant rejects the
        // invocation on exit.
        nodeAssert.throws(() => buffer.write(6), (error: any) => {
            nodeAssert.strictEqual(error.violation?.contract, '@invariant');
            return true;
        });
    });

    test('a call that leaves the instance valid is accepted', () => {
        const buffer = Buffer.new() as any;

        buffer.write(6);

        nodeAssert.strictEqual(buffer._pending, 6);
    });
});

describe('A shared member is a boundary when a caller names it', () => {
    class Report extends Contracted {
        public _rows = 0;

        @demands(({ args: [rows] }) => rows > 0 && rows <= 100)
        summarize(rows: number): number { return this.count(rows); }

        /** Guarded, because `report.count(rows)` is a boundary like any other. */
        @demands(({ args: [rows] }) => rows > 0)
        count(rows: number): number { return this._rows + rows; }
    }

    test('the external path to the shared member evaluates its own arm', () => {
        const report = Report.new() as any;

        // An unadorned name is on the prototype and the proxy wraps it, so this is
        // a boundary even though every intended caller is a verb of the class.
        nodeAssert.throws(() => report.count(-5), /@demands failed/);
        nodeAssert.throws(() => report.count(0), /@demands failed/);
    });

    test('a keyword-private member is a boundary too, and its arm runs', () => {
        class Guarded extends Contracted {
            @demands(({ args: [n] }) => n > 0)
            private helper(n: number): number { return n; }

            /** Wider than `helper`'s arm, so the internal edge is what is skipped. */
            read(n: number): number { return this.helper(n); }
        }

        const guarded = Guarded.new() as any;

        // `this.helper` is the raw target, so the arm is skipped on the internal edge.
        nodeAssert.strictEqual(guarded.read(-1), -1);

        // The modifier is erased, so an external reference reaches the proxy and the
        // same arm does run: a `private` member is a boundary, not an internal one.
        nodeAssert.throws(() => guarded.helper(-1), /@demands failed/);
    });
});

/**
 * A requirement no state records cannot be seen by any contract, because the
 * instance is identical either way. The guard then belongs in the body of the
 * feature that performs the work, which is the one check an internal call cannot
 * skip.
 */
describe('A guard in the body covers every caller', () => {
    class Buffer extends Contracted {
        public _pending = 0;

        @demands(({ self }: DemandsSubject<Buffer>) => self._pending >= 0)
        write(n: number): void { this.append(n); }

        append(n: number): void {
            if (this._pending + n > 10) throw new RangeError('buffer overflow');

            this._pending += n;
        }
    }

    test('the caller is refused where the internal call arrives', () => {
        const buffer = Buffer.new() as any;

        buffer.write(6);

        nodeAssert.throws(() => buffer.write(6), /buffer overflow/);
    });

    test('a call within the bound is served', () => {
        const buffer = Buffer.new() as any;

        nodeAssert.strictEqual(buffer.write(4), undefined);
        nodeAssert.strictEqual(buffer._pending, 4);
    });
});
