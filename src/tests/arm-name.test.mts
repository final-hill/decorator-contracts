import {
    AssertionError, Contracted, demands, ensures, getContractMetadata, invariant,
    type ContractViolation, type DemandsSubject, type EnsuresSubject,
} from '@final-hill/decorator-contracts';
import { describe, test } from 'node:test';
import nodeAssert from 'node:assert/strict';

/**
 * https://github.com/final-hill/decorator-contracts/issues/379
 *
 * A handler that must tell one arm from another needs a key that is not the
 * predicate's source text. The source text is whatever `toString()` returns, which
 * a build may rewrite, and two schema arms from one vendor share it. `failedIndices`
 * indexes a composition list the handler never receives, and a handler declared once
 * on a base feature cannot resolve a subclass's arm by looking the base up through
 * `getFeatureContracts`.
 *
 * So the arm carries a name, and the violation reports it next to the two facts it
 * already reported. The tests below pin the record, the message, and the refusal of
 * a name that would not identify anything.
 */

/** Reads the violation a call raises. */
const violationOf = (fn: () => unknown): ContractViolation => {
    try {
        fn();
    } catch (error) {
        nodeAssert.strictEqual(error instanceof AssertionError, true, 'expected an AssertionError');

        return (error as AssertionError).violation!;
    }

    return nodeAssert.fail('expected the call to raise');
};

describe('A named arm is identified in the violation record', () => {
    const tier = ({ args: [x] }: DemandsSubject<Contracted, [number]>) => x === 1,
        row = ({ args: [x] }: DemandsSubject<Contracted, [number]>) => x === 2;

    class Base extends Contracted {
        @demands(tier, { name: 'tier' })
        read(_x: number): void { }
    }

    class Sub extends Base {
        @demands(row, { name: 'row', allowWeakening: true })
        override read(_x: number): void { }
    }

    test('each failing arm carries its index, name, and description', () => {
        const violation = violationOf(() => (Sub.new() as Sub).read(99));

        nodeAssert.deepStrictEqual(violation.failedIndices, [0, 1]);
        nodeAssert.deepStrictEqual(violation.failedArms!, [
            { index: 0, name: 'tier', predicate: String(tier) },
            { index: 1, name: 'row', predicate: String(row) },
        ]);
    });

    test('a handler resolves a subclass arm from a name, which the index cannot', () => {
        // The shape the option exists for: the base declares the handler and the
        // subclass adds an arm, so a lookup through `getFeatureContracts(Base, …)`
        // would not know about index 1.
        let named: string[] = [];

        class Handler extends Contracted {
            @demands(tier, {
                name: 'tier',
                onViolation: violation => {
                    named = (violation.failedArms ?? []).map(arm => arm.name ?? '<unnamed>');

                    return new Error('denied');
                },
            })
            read(_x: number): void { }
        }

        class HandlerSub extends Handler {
            @demands(row, { name: 'row', allowWeakening: true })
            override read(_x: number): void { }
        }

        nodeAssert.throws(() => (HandlerSub.new() as HandlerSub).read(99), /denied/);
        nodeAssert.deepStrictEqual(named, ['tier', 'row']);
    });

    test('the message names a named arm and leaves an unnamed one as before', () => {
        class Foo extends Contracted {
            @demands(() => false, { name: 'tier' })
            @demands(() => false)
            m(): void { }
        }

        const error = (() => {
            try {
                (Foo.new() as any).m();
            } catch (caught) {
                return caught as AssertionError;
            }

            return nodeAssert.fail('expected the call to raise');
        })();

        // Decorators evaluate bottom-up, so the inner, nameless arm is #1.
        nodeAssert.match(error.message, /predicate #1:/);
        nodeAssert.match(error.message, /predicate #2 'tier':/);
        nodeAssert.doesNotMatch(error.message, /predicate #1 '/);
    });

    test('an arm that declares no name reports `undefined` rather than omitting the entry', () => {
        class Foo extends Contracted {
            @demands(() => false)
            m(): void { }
        }

        const violation = violationOf(() => (Foo.new() as any).m());

        nodeAssert.deepStrictEqual(violation.failedArms!, [{ index: 0, predicate: '()=>false' }]);
        nodeAssert.strictEqual(Object.hasOwn(violation.failedArms![0], 'name'), false);
    });

    test('a name belongs to the arm at its index, not to the nth failing arm', () => {
        // The bottom decorator evaluates first, so `passes` is index 0 and holds,
        // while `fails` is index 1 and rejects. Position 0 of `failedIndices` is then
        // arm 1, which is the one arrangement that tells an index apart from a
        // position.
        class Foo extends Contracted {
            @demands(({ args: [x] }: DemandsSubject<Contracted, [number]>) => x === 7, { name: 'fails' })
            @demands(({ args: [x] }: DemandsSubject<Contracted, [number]>) => x > 0, { name: 'passes' })
            m(_x: number): void { }
        }

        const violation = violationOf(() => (Foo.new() as Foo).m(99));

        nodeAssert.deepStrictEqual(violation.failedIndices, [1]);
        nodeAssert.deepStrictEqual(violation.failedArms!, [
            { index: 1, name: 'fails', predicate: '({args:[x]})=>x===7' },
        ]);
    });

    test('every entry carries its own index, predicate, and name together', () => {
        // Three arms in source order `a`, `b`, `c`, so they evaluate `c` (index 0),
        // `b` (index 1), `a` (index 2). Only `c` holds for the argument 2, leaving the
        // two failures at indices 1 and 2 — positions 0 and 1 — so every name below
        // is the wrong one if it is read by position.
        const three = ({ args: [x] }: DemandsSubject<Contracted, [number]>) => x === 3;

        class Foo extends Contracted {
            @demands(tier, { name: 'a' })
            @demands(three, { name: 'b' })
            @demands(row, { name: 'c' })
            m(_x: number): void { }
        }

        const violation = violationOf(() => (Foo.new() as Foo).m(2));

        nodeAssert.deepStrictEqual(violation.failedIndices, [1, 2]);
        nodeAssert.deepStrictEqual(violation.failedArms!, [
            { index: 1, name: 'b', predicate: String(three) },
            { index: 2, name: 'a', predicate: String(tier) },
        ]);
    });
});

describe('`@ensures` and `@invariant` report names the same way', () => {
    test('a failing postcondition arm carries its name', () => {
        class Foo extends Contracted {
            @ensures(({ result }: EnsuresSubject<Contracted, [number], number>) => result > 0, { name: 'positive' })
            m(): number { return -1; }
        }

        const violation = violationOf(() => (Foo.new() as Foo).m());

        nodeAssert.strictEqual(violation.contract, '@ensures');
        nodeAssert.deepStrictEqual(violation.failedArms!.map(arm => arm.name), ['positive']);
    });

    test('a class-level invariant arm carries its name, which is the only way to tell several apart', () => {
        @invariant(({ self: _self }) => true, { name: 'sane' })
        @invariant(({ self: _self }) => false, { name: 'balanced' })
        class Foo extends Contracted { }

        const violation = violationOf(() => Foo.new());

        nodeAssert.strictEqual(violation.contract, '@invariant');
        nodeAssert.strictEqual(violation.feature, undefined);
        nodeAssert.deepStrictEqual(violation.failedArms!.map(arm => arm.name), ['balanced']);
    });

    test('a schema arm can be named, since two vendors can describe an arm identically', () => {
        const acme = (message: string) => ({
            '~standard': { version: 1 as const, vendor: 'acme', validate: () => ({ issues: [{ message }] }) },
        });

        class Foo extends Contracted {
            @demands(acme('first') as any, { name: 'first' })
            @demands(acme('second') as any, { name: 'second' })
            m(_x: number): void { }
        }

        const violation = violationOf(() => (Foo.new() as Foo).m(1));

        // Both descriptions are identical, so the text cannot tell them apart; the
        // name can.
        nodeAssert.strictEqual(violation.predicates[0], violation.predicates[1]);
        nodeAssert.deepStrictEqual(violation.failedArms!.map(arm => arm.name), ['second', 'first']);
    });
});

describe('`failedArms` is optional for a violation a consumer assembles', () => {
    test('a hand-built violation satisfies the published type', () => {
        // The field is optional so that this compiles. It would not if the field were
        // required, which is what makes the addition source-compatible for a consumer
        // who builds a record rather than reading one.
        const hand: ContractViolation = {
            contract: '@demands',
            className: 'Foo',
            feature: 'm',
            failedIndices: [0],
            predicates: ['() => false'],
        };

        nodeAssert.strictEqual(hand.failedArms, undefined);
    });
});

describe('A name that would identify two arms is refused', () => {
    test('two arms of one class may not share a name', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(() => true, { name: 'same' })
                @demands(() => true, { name: 'same' })
                m(): void { }
            }

            return Foo;
        }, (error: any) => error instanceof TypeError && /named 'same'/.test(error.message));
    });

    test('a subclass arm may not reuse an inherited name, because one handler sees both', () => {
        class Base extends Contracted {
            @demands(() => true, { name: 'tier' })
            read(): void { }
        }

        nodeAssert.throws(() => {
            class Sub extends Base {
                @demands(() => true, { name: 'tier', allowWeakening: true })
                override read(): void { }
            }

            return Sub;
        }, (error: any) => error instanceof TypeError && /named 'tier'/.test(error.message));
    });

    test('`@ensures` and `@invariant` refuse a duplicate the same way', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @ensures(() => true, { name: 'same' })
                @ensures(() => true, { name: 'same' })
                m(): void { }
            }

            return Foo;
        }, TypeError);

        nodeAssert.throws(() => {
            @invariant(() => true, { name: 'same' })
            @invariant(() => true, { name: 'same' })
            class Bar extends Contracted { }

            return Bar;
        }, TypeError);
    });

    test('a nameless arm never collides with another nameless arm', () => {
        class Foo extends Contracted {
            @demands(() => true)
            @demands(() => true)
            m(): void { }
        }

        nodeAssert.strictEqual(getContractMetadata(Foo).demands.m?.length, 1);
    });
});
