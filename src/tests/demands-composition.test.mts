import {
    AssertionError, Contracted, demands, getContractMetadata, getFeatureContracts, type DemandsSubject,
} from '@final-hill/decorator-contracts';
import { describe, test } from 'node:test';
import nodeAssert from 'node:assert/strict';

/**
 * https://github.com/final-hill/decorator-contracts/issues/377
 *
 * A precondition composes in two directions at once, and they are different
 * operations:
 *
 * - **Within one class** the arms are ANDed. Several `@demands` on one method are
 *   clauses of a single `require` assertion, and Design by Contract ANDs those
 *   clauses.
 * - **Across classes** the classes are ORed. A subclass may accept wider input than
 *   its superclass, so each class contributes one conjunction and satisfying any
 *   conjunction admits the call.
 *
 * So the requirement is `(a1 ∧ a2) ∨ (b1 ∧ b2) …`. These pin that shape by
 * behaviour, so a change back to a flat OR — or to a flat AND — fails here rather
 * than only in prose.
 */

describe('Arms declared in one class are ANDed', () => {
    test('a call is admitted only when every clause of the class holds', () => {
        class Foo extends Contracted {
            @demands(({ args: [x] }) => x % 2 === 0)
            @demands(({ args: [x] }) => x >= 100)
            bar(x: number): number { return x; }
        }

        const foo = Foo.new() as Foo;

        nodeAssert.strictEqual(foo.bar(100), 100, 'even and large');
        nodeAssert.strictEqual(foo.bar(102), 102, 'even and large');
        nodeAssert.throws(() => foo.bar(2), AssertionError, 'even, but not large');
        nodeAssert.throws(() => foo.bar(101), AssertionError, 'large, but not even');
        nodeAssert.throws(() => foo.bar(3), AssertionError, 'neither clause');
    });

    test('a second clause narrows what a single clause would admit', () => {
        class Wide extends Contracted {
            @demands(({ args: [x] }) => x > 0)
            only(x: number): number { return x; }
        }

        class Narrow extends Contracted {
            @demands(({ args: [x] }) => x > 0)
            @demands(({ args: [x] }) => x < 10)
            only(x: number): number { return x; }
        }

        nodeAssert.strictEqual((Wide.new() as Wide).only(50), 50);
        nodeAssert.throws(() => (Narrow.new() as Narrow).only(50), AssertionError, 'the second clause narrows');
    });

    test('every clause is evaluated, so a failure names each one that rejected', () => {
        class Foo extends Contracted {
            // The bottom decorator runs first and rejects; the top one holds. Both
            // are clauses of one conjunction, so the failure records the rejecting
            // clause and the call is still refused.
            @demands(({ args: [x] }: DemandsSubject<Foo, [number]>) => x > 0)
            @demands(({ args: [x] }: DemandsSubject<Foo, [number]>) => x < 0)
            m(_x: number): void { }
        }

        try {
            (Foo.new() as Foo).m(5);
            nodeAssert.fail('expected the negative clause to reject');
        } catch (caught) {
            const error = caught as any;

            nodeAssert.deepStrictEqual(error.violation.failedIndices, [0]);
            nodeAssert.match(error.message, /1 of 2 predicates unsatisfied/);
        }
    });

    test('a clause that throws fails its class conjunction', () => {
        class Foo extends Contracted {
            @demands(() => true)
            @demands(() => { throw new TypeError('bug'); })
            m(): void { }
        }

        // The throwing clause is not a verdict but a fault, and it fails the
        // conjunction rather than being excused by its sibling.
        nodeAssert.throws(() => (Foo.new() as Foo).m(), TypeError);
    });
});

describe('Classes are ORed, so each contributes one alternative conjunction', () => {
    test('an inherited conjunction admits a call the subclass conjunction rejects', () => {
        class Base extends Contracted {
            @demands(({ args: [x] }) => x >= 0)
            foo(x: number): number { return x; }
        }

        class Sub extends Base {
            @demands(({ args: [x] }) => x === 42)
            override foo(x: number): number { return x; }
        }

        const sub = Sub.new() as Sub;

        nodeAssert.strictEqual(sub.foo(0), 0, 'the base conjunction admits zero');
        nodeAssert.strictEqual(sub.foo(7), 7, 'the base conjunction admits seven');
        nodeAssert.strictEqual(sub.foo(42), 42, 'the subclass conjunction admits forty-two');
        nodeAssert.throws(() => sub.foo(-1), AssertionError, 'neither conjunction admits a negative');
    });

    test('two clauses in the subclass are ANDed against each other, then ORed with the base', () => {
        class Base extends Contracted {
            @demands(({ args: [x] }) => x >= 1000)
            m(x: number): number { return x; }
        }

        class Sub extends Base {
            @demands(({ args: [x] }) => x > 0)
            @demands(({ args: [x] }) => x < 10)
            override m(x: number): number { return x; }
        }

        const sub = Sub.new() as Sub;

        nodeAssert.strictEqual(sub.m(1000), 1000, 'the base conjunction alone');
        nodeAssert.strictEqual(sub.m(5), 5, 'both subclass clauses hold');
        nodeAssert.throws(() => sub.m(50), AssertionError, 'the subclass conjunction fails, and the base does too');
        nodeAssert.throws(() => sub.m(-1), AssertionError, 'neither conjunction admits a negative');
    });

    test('a grandchild adds a third alternative, not a third conjunct', () => {
        class Base extends Contracted {
            @demands(({ args: [x] }) => x === 1)
            m(x: number): number { return x; }
        }

        class Middle extends Base {
            @demands(({ args: [x] }) => x === 2)
            override m(x: number): number { return x; }
        }

        class Leaf extends Middle {
            @demands(({ args: [x] }) => x === 3)
            override m(x: number): number { return x; }
        }

        const leaf = Leaf.new() as Leaf;

        nodeAssert.strictEqual(leaf.m(1), 1, 'base alternative');
        nodeAssert.strictEqual(leaf.m(2), 2, 'middle alternative');
        nodeAssert.strictEqual(leaf.m(3), 3, 'leaf alternative');
        nodeAssert.throws(() => leaf.m(4), AssertionError, 'no class admits four');
    });
});

/**
 * The awaited composition is a second loop, and the synchronous cases above cannot
 * pin it: a suite whose async fixtures keep every arm in one class sees the same
 * verdict whether the loop admits on the first conjunction or the last. These put
 * one conjunction in each of two classes, so admitting on the wrong one is visible.
 */
describe('The awaited precondition composes the same OR of ANDs', () => {
    test('an inherited conjunction admits a call the subclass conjunction rejects', async () => {
        class Base extends Contracted {
            @demands(async ({ args: [x] }) => x >= 0, { awaitPredicate: true })
            async foo(x: number): Promise<number> { return x; }
        }

        class Sub extends Base {
            @demands(async ({ args: [x] }) => x === 42, { awaitPredicate: true })
            override async foo(x: number): Promise<number> { return x; }
        }

        const sub = Sub.new() as Sub;

        nodeAssert.strictEqual(await sub.foo(0), 0, 'the base conjunction admits zero');
        nodeAssert.strictEqual(await sub.foo(7), 7, 'the base conjunction admits seven');
        nodeAssert.strictEqual(await sub.foo(42), 42, 'the subclass conjunction admits forty-two');
        await nodeAssert.rejects(() => sub.foo(-1), AssertionError, 'neither conjunction admits a negative');
    });

    test('two awaited clauses in one class are ANDed, then ORed with the inherited class', async () => {
        class Base extends Contracted {
            @demands(async ({ args: [x] }) => x >= 1000, { awaitPredicate: true })
            async m(x: number): Promise<number> { return x; }
        }

        class Sub extends Base {
            @demands(async ({ args: [x] }) => x > 0, { awaitPredicate: true })
            @demands(async ({ args: [x] }) => x < 10, { awaitPredicate: true })
            override async m(x: number): Promise<number> { return x; }
        }

        const sub = Sub.new() as Sub;

        nodeAssert.strictEqual(await sub.m(1000), 1000, 'the base conjunction alone');
        nodeAssert.strictEqual(await sub.m(5), 5, 'both subclass clauses hold');
        await nodeAssert.rejects(
            () => sub.m(50),
            AssertionError,
            'the subclass conjunction fails, and the base does too',
        );
        await nodeAssert.rejects(() => sub.m(-1), AssertionError, 'neither conjunction admits a negative');
    });
});

describe('Inspection reports the grouping the runtime evaluates', () => {
    test('`demands` splits inherited conjunctions from the subclass conjunction', () => {
        class Base extends Contracted {
            @demands(({ args: [x] }) => x >= 0)
            @demands(({ args: [x] }) => x !== 99)
            m(x: number): number { return x; }
        }

        class Sub extends Base {
            @demands(({ args: [x] }) => x === 42)
            override m(x: number): number { return x; }
        }

        const { demands: groups } = getFeatureContracts(Sub, 'm');

        nodeAssert.deepStrictEqual(groups.map(group => group.arms.length), [2, 1],
            'two base clauses in one conjunction, and the subclass in another');
        nodeAssert.strictEqual(groups[0].arms.length + groups[1].arms.length, 3, 'every arm is reported exactly once');
    });

    test('a feature with no precondition reports an empty group list', () => {
        class Foo extends Contracted {
            plain(): void { }
        }

        nodeAssert.deepStrictEqual(getFeatureContracts(Foo, 'plain').demands, []);
        nodeAssert.deepStrictEqual(getContractMetadata(Foo).demands.plain, undefined);
    });

    test('the groups are frozen, and each arm is frozen', () => {
        class Foo extends Contracted {
            @demands(() => true)
            m(): void { }
        }

        const { demands: groups } = getFeatureContracts(Foo, 'm'),
            [only] = groups;

        nodeAssert.strictEqual(Object.isFrozen(groups), true);
        nodeAssert.strictEqual(Object.isFrozen(only), true);
        nodeAssert.strictEqual(Object.isFrozen(only.arms), true);
        nodeAssert.strictEqual(Object.isFrozen(only.arms[0]), true);
    });

    test('the class tag is not exposed through the group or its entry', () => {
        class Foo extends Contracted {
            @demands(() => true)
            m(): void { }
        }

        const [group] = getFeatureContracts(Foo, 'm').demands;

        // The class tag is the runtime's bookkeeping: an enumerable field would leak
        // it through the "safe" accessor and let a consumer forge a grouping.
        nodeAssert.deepStrictEqual(Reflect.ownKeys(group), ['arms']);
        nodeAssert.deepStrictEqual(Reflect.ownKeys(group.arms[0]), ['arm', 'options'],
            'only the declared fields, and no internal tag');
    });
});

describe('A single normalizer per class, and one per OR alternative', () => {
    const normalizeTo = (value: unknown) => ({
        '~standard': {
            version: 1 as const,
            vendor: 'test',
            validate: () => ({ value }),
        },
    });

    test('two normalizing arms in one class are refused, because a conjunction has one value', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(normalizeTo([1]), { normalize: true })
                @demands(normalizeTo([2]), { normalize: true })
                m(_x: number): void { }
            }

            void Foo;
        }, /declares 2 normalizing arms in one class/);
    });

    test('a normalizing arm in each of two classes is accepted, because they are alternatives', () => {
        class Base extends Contracted {
            @demands(normalizeTo([1]), { normalize: true })
            m(_x: number): void { }
        }

        // Each class's conjunction has its own single normalizer, so they never
        // have to agree; the class that admits the call decides the arguments.
        nodeAssert.doesNotThrow(() => {
            class Sub extends Base {
                @demands(normalizeTo([2]), { normalize: true })
                override m(_x: number): void { }
            }

            void Sub;
        });
    });
});
