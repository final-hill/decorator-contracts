import { describe, test } from 'node:test';
import nodeAssert from 'node:assert/strict';
import { Contracted, demands, ensures, invariant, rescue } from '@final-hill/decorator-contracts';
import type { StandardSchemaV1 } from '@final-hill/decorator-contracts';

/**
 * https://github.com/final-hill/decorator-contracts/issues/362
 *
 * A contract predicate must answer with a boolean, which is right for a
 * synchronous feature and wrong for one whose exit boundary is already a promise.
 * `awaitPredicate` moves the verdict to the same microtask the exit checks
 * occupy, and it is refused everywhere that cannot happen.
 *
 * Awaiting decides only *when* a verdict arrives, not what it means: a predicate
 * that cannot answer — whether it threw or rejected — is a failed arm, so a
 * sibling `@demands` arm may nonetheless permit the call, and every arm failing is
 * what raises.
 */

/** A hand-rolled schema, so the suite proves the refusal needs no provider. */
const schema = <Input,>(
    validate: (value: unknown) => StandardSchemaV1.Result<unknown>,
): StandardSchemaV1<Input, unknown> => ({
    '~standard': { version: 1, vendor: 'hand-rolled', validate },
});

/** Captures the value a rejected call raises, which `rejects` discards. */
const rejection = async (call: () => unknown): Promise<any> => {
    try {
        await call();
    } catch (error) {
        return error;
    }

    throw new Error('expected the call to reject');
};

/** An error a predicate deliberately raises, to prove it survives unchanged. */
class Denied extends Error { }

describe('An awaited predicate on an async feature', () => {
    describe('`@demands`', () => {
        test('a satisfied awaited predicate permits the call', async () => {
            @invariant(() => true)
            class Account extends Contracted {
                public _balance = 10;

                @demands(
                    async ({ self, args: [amount] }) => self._balance - amount >= 0,
                    { awaitPredicate: true },
                )
                async withdraw(amount: number): Promise<void> {
                    await Promise.resolve();
                    this._balance -= amount;
                }
            }

            const account = Account.new() as Account;

            await account.withdraw(4);
            nodeAssert.equal(account._balance, 6);
        });

        test('an unsatisfied awaited predicate rejects with the contract failure', async () => {
            @invariant(() => true)
            class Account extends Contracted {
                public _balance = 10;

                @demands(
                    async ({ self, args: [amount] }) => self._balance - amount >= 0,
                    { awaitPredicate: true },
                )
                async withdraw(amount: number): Promise<void> {
                    await Promise.resolve();
                    this._balance -= amount;
                }
            }

            const account = Account.new() as Account;

            await nodeAssert.rejects(() => account.withdraw(20), {
                name: 'AssertionError',
                message: /@demands failed for Account\.withdraw/,
            });
            nodeAssert.equal(account._balance, 10, 'the body never ran');
        });

        test('the predicate is awaited before the body starts', async () => {
            const order: string[] = [];

            @invariant(() => true)
            class Foo extends Contracted {
                @demands(
                    async () => {
                        await Promise.resolve();
                        order.push('predicate');

                        return true;
                    },
                    { awaitPredicate: true },
                )
                async m(): Promise<void> {
                    order.push('body');
                }
            }

            await (Foo.new() as Foo).m();

            nodeAssert.deepEqual(order, ['predicate', 'body']);
        });

        test('the instance is read-only inside an awaited predicate', async () => {
            @invariant(() => true)
            class Foo extends Contracted {
                public _value = 0;

                @demands(
                    async ({ self }) => {
                        await Promise.resolve();
                        (self as any)._value = 5;

                        return true;
                    },
                    { awaitPredicate: true },
                )
                async m(): Promise<void> { }
            }

            const foo = Foo.new() as Foo;

            await nodeAssert.rejects(() => foo.m(), /may not assign '_value'/);
            nodeAssert.equal(foo._value, 0);
        });
    });

    describe('`@ensures`', () => {
        test('a satisfied awaited postcondition is checked after the body settles', async () => {
            @invariant(() => true)
            class Account extends Contracted {
                public _balance = 0;

                @ensures(
                    async ({ self, args: [amount], old }) => self._balance === old._balance + amount,
                    { awaitPredicate: true },
                )
                async deposit(amount: number): Promise<void> {
                    await Promise.resolve();
                    this._balance += amount;
                }
            }

            const account = Account.new() as Account;

            await account.deposit(5);
            nodeAssert.equal(account._balance, 5);
        });

        test('an awaited postcondition the body breaks rejects', async () => {
            @invariant(() => true)
            class Account extends Contracted {
                public _balance = 0;

                @ensures(
                    async ({ self, args: _args, old }) => self._balance === old._balance,
                    { awaitPredicate: true },
                )
                async mutate(): Promise<void> {
                    await Promise.resolve();
                    this._balance = 99;
                }
            }

            const account = Account.new() as Account;

            await nodeAssert.rejects(() => account.mutate(), {
                name: 'AssertionError',
                message: /@ensures failed for Account\.mutate/,
            });
        });

        test('every awaited arm is evaluated, because `@ensures` is AND-composed', async () => {
            const observed: number[] = [];

            @invariant(() => true)
            class Foo extends Contracted {
                public _value = 0;

                @ensures(
                    async ({ result }) => {
                        await Promise.resolve();
                        observed.push(result as number);

                        return true;
                    },
                    { awaitPredicate: true },
                )
                @ensures(
                    async () => {
                        await Promise.resolve();
                        observed.push(-1);

                        return false;
                    },
                    { awaitPredicate: true },
                )
                async m(): Promise<number> {
                    this._value = 1;

                    return 42;
                }
            }

            await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
                name: 'AssertionError',
                message: /1 of 2 predicates unsatisfied/,
            });
            nodeAssert.deepEqual(observed, [-1, 42], 'both arms ran, the failing one recorded');
        });
    });

    describe('what a verdict means is unaffected by awaiting', () => {
        test('a rejected predicate is a failed arm, so a sibling class may permit the call', async () => {
            // The rejecting arm and the permitting arm are in different classes,
            // so their conjunctions are ORed: the base rejects, the subclass
            // admits, and the call proceeds. Within one class the arms would AND
            // instead, which is why the two are split across classes here.
            @invariant(() => true)
            class Base extends Contracted {
                @demands(
                    async () => { throw new Denied('cannot answer'); },
                    { awaitPredicate: true },
                )
                async m(): Promise<void> { }
            }

            @invariant(() => true)
            class Sub extends Base {
                @demands(() => true)
                override async m(): Promise<void> { }
            }

            const sub = Sub.new() as Sub;

            // The rejecting class is evaluated first and fails; the subclass
            // conjunction admits the call. A rejection that aborted the composition
            // would deny a call the contract permits.
            await sub.m();
        });

        test('when every arm fails the rejection is raised instead of an AssertionError', async () => {
            @invariant(() => true)
            class Foo extends Contracted {
                @demands(
                    async () => { throw new Denied('cannot answer'); },
                    { awaitPredicate: true },
                )
                async m(): Promise<void> { }
            }

            const raised = await rejection(() => (Foo.new() as Foo).m());

            nodeAssert.equal(raised instanceof Denied, true, 'the declared error survives');
            nodeAssert.equal(raised.violation.contract, '@demands');
            nodeAssert.deepEqual(raised.violation.thrownIndices, [0]);
        });

        test('a resolution that is not a boolean is refused', async () => {
            @invariant(() => true)
            class Foo extends Contracted {
                @demands(async () => 1 as any, { awaitPredicate: true })
                async m(): Promise<void> { }
            }

            await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
                name: 'AssertionError',
                message: /returned a number \(1\); contract predicates must return a boolean/,
            });
        });

        test('an arm that declared no option is refused even beside an awaited one', async () => {
            @invariant(() => true)
            class Foo extends Contracted {
                // Evaluated last, so the awaited arm runs first and the contract is
                // already on the awaited path when this arm is decided.
                @demands((async () => Promise.resolve(true)) as any)
                @demands(async () => false, { awaitPredicate: true })
                async m(): Promise<void> { }
            }

            await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
                name: 'AssertionError',
                message: '@demands predicate #2 for Foo.m returned a Promise '
                    + '(contract predicates must be synchronous); contract predicates must return a boolean',
            });
        });
    });

    describe('a normalizing schema composes with an awaited arm', () => {
        test('`@demands` replaces the arguments when the schema arm runs first', async () => {
            const magnitude = schema<[number]>(value => ({
                value: [Math.abs((value as number[])[0])],
            }));

            @invariant(() => true)
            class Foo extends Contracted {
                public _seen = Number.NaN;

                // The schema is the bottom decorator, so it is evaluated first and
                // decides the arguments the body receives.
                @demands(async () => true, { awaitPredicate: true })
                @demands(magnitude, { normalize: true })
                async m(n: number): Promise<void> { this._seen = n; }
            }

            const foo = Foo.new() as Foo;

            await foo.m(-5);
            nodeAssert.equal(foo._seen, 5);
        });

        test('`@ensures` replaces the result when the schema arm normalizes', async () => {
            const tagged = schema<unknown>(value => ({ value: `v:${String(value)}` }));

            @invariant(() => true)
            class Foo extends Contracted {
                @ensures(async () => true, { awaitPredicate: true })
                @ensures(tagged, { normalize: true })
                async m(): Promise<number> { return 7; }
            }

            nodeAssert.equal(await (Foo.new() as Foo).m(), 'v:7');
        });
    });

    describe('the exit checks stay in the tick the body settles in', () => {
        test('a synchronous `@ensures` does not push the exit `@invariant` past a microtask', async () => {
            const order: string[] = [];

            @invariant(() => { order.push('invariant'); return true; })
            class Foo extends Contracted {
                @ensures(() => { order.push('ensures'); return true; })
                async m(): Promise<void> { order.push('body'); }
            }

            const foo = Foo.new() as Foo;

            order.length = 0;

            const pending = foo.m();

            // Queued after the body has started, so it runs after the body settles.
            // The exit checks belong to that same tick: a caller resuming here must
            // not observe state the exit invariant has not approved.
            queueMicrotask(() => order.push('competing'));

            await pending;
            order.push('caller');

            nodeAssert.deepEqual(order, ['invariant', 'body', 'ensures', 'invariant', 'competing', 'caller']);
        });

        test('the exit `@invariant` still runs after an awaited postcondition', async () => {
            @invariant(({ self }) => self._value <= 1)
            class Foo extends Contracted {
                public _value = 0;

                @ensures(async () => true, { awaitPredicate: true })
                async m(): Promise<void> {
                    await Promise.resolve();
                    this._value = 99;   // breaks the invariant
                }
            }

            await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
                name: 'AssertionError',
                message: /@invariant failed for Foo/,
            });
        });
    });

    describe('the extra await boundary is visible', () => {
        test('another feature may observe the instance while the precondition is pending', async () => {
            let release!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });

            @invariant(({ self }) => self._value >= 0)
            class Foo extends Contracted {
                public _value = 0;

                @demands(
                    async ({ self }) => {
                        await gate;

                        return self._value === 0;
                    },
                    { awaitPredicate: true },
                )
                async bump(): Promise<void> {
                    this._value = 1;
                }

                async read(): Promise<number> {
                    return this._value;
                }
            }

            const foo = Foo.new() as Foo;
            const pending = foo.bump();

            // The precondition has suspended and the body has not started, so the
            // instance is observable in the state the precondition is about to approve.
            nodeAssert.equal(await foo.read(), 0);

            release();
            await pending;

            nodeAssert.equal(await foo.read(), 1);
        });

        test('a rejected precondition does not reach `@rescue`, for the reason a throw does not', async () => {
            let rescued = 0;

            @invariant(() => true)
            class Foo extends Contracted {
                @rescue(() => { rescued++; })
                @demands(async () => false, { awaitPredicate: true })
                async m(): Promise<void> { }
            }

            await nodeAssert.rejects(() => (Foo.new() as Foo).m(), { name: 'AssertionError' });
            nodeAssert.equal(rescued, 0, 'a precondition has no body for a retry to resume');
        });
    });
});

describe('An awaited predicate on an async generator', () => {
    describe('`@demands`', () => {
        test('a satisfied awaited predicate permits the traversal', async () => {
            @invariant(() => true)
            class Stream extends Contracted {
                @demands(
                    async ({ args: [count] }) => {
                        await Promise.resolve();

                        return count > 0;
                    },
                    { awaitPredicate: true },
                )
                async *gen(count: number): AsyncGenerator<number> {
                    for (let i = 0; i < count; i++) yield i;
                }
            }

            const collected: number[] = [];

            for await (const value of (Stream.new() as Stream).gen(3)) collected.push(value);

            nodeAssert.deepEqual(collected, [0, 1, 2]);
        });

        test('the call returns an async iterator, not a promise', () => {
            @invariant(() => true)
            class Stream extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                async *gen(): AsyncGenerator<number> { yield 1; }
            }

            const iterator = (Stream.new() as Stream).gen();

            nodeAssert.equal(typeof iterator[Symbol.asyncIterator], 'function');
            nodeAssert.equal(iterator[Symbol.asyncIterator](), iterator);
            nodeAssert.equal((iterator as any).then, undefined, 'the call itself is not thenable');
        });

        test('the verdict settles inside the first step, before the body starts', async () => {
            const order: string[] = [];

            @invariant(() => true)
            class Stream extends Contracted {
                @demands(
                    async () => {
                        await Promise.resolve();
                        order.push('predicate');

                        return true;
                    },
                    { awaitPredicate: true },
                )
                async *gen(): AsyncGenerator<number> {
                    order.push('body');
                    yield 1;
                }
            }

            const iterator = (Stream.new() as Stream).gen();

            order.push('call');

            await iterator.next();

            nodeAssert.deepEqual(order, ['call', 'predicate', 'body']);
        });

        test('an unsatisfied awaited predicate rejects the first step', async () => {
            @invariant(() => true)
            class Stream extends Contracted {
                public _started = false;

                @demands(async () => false, { awaitPredicate: true })
                async *gen(): AsyncGenerator<number> {
                    this._started = true;
                    yield 1;
                }
            }

            const stream = Stream.new() as Stream;

            await nodeAssert.rejects(
                () => stream.gen().next(),
                { name: 'AssertionError', message: /@demands failed for Stream\.gen/ },
            );
            nodeAssert.equal(stream._started, false, 'the body never ran');
        });

        test('a failing precondition does not reach `@rescue`, for the reason a rejection does not', async () => {
            let rescued = 0;

            @invariant(() => true)
            class Stream extends Contracted {
                @rescue(() => { rescued++; })
                @demands(async () => false, { awaitPredicate: true })
                async *gen(): AsyncGenerator<number> { yield 1; }
            }

            await nodeAssert.rejects(() => (Stream.new() as Stream).gen().next(), { name: 'AssertionError' });
            nodeAssert.equal(rescued, 0, 'a precondition has no body for a retry to resume');
        });

        test('a rejected precondition is not retried by a later step', async () => {
            let bodyRuns = 0;

            @invariant(() => true)
            class Stream extends Contracted {
                @demands(async ({ args: [count] }) => count > 0, { awaitPredicate: true })
                async *gen(count: number): AsyncGenerator<number> { bodyRuns++; yield count; }
            }

            const iterator = (Stream.new() as Stream).gen(-1);

            // The traversal never started, so every later step must meet the same
            // precondition rather than advancing the iterator the call created.
            for (let step = 0; step < 3; step++)
                await nodeAssert.rejects(() => iterator.next(), {
                    name: 'AssertionError',
                    message: /@demands failed for Stream\.gen/,
                });

            nodeAssert.equal(bodyRuns, 0, 'the body never ran');
        });

        // Both operations end a traversal without producing a value, so both must meet
        // the call's precondition first. `throw` is the one that can be missed: forwarding
        // its argument straight to the native iterator would surface the body's own error
        // and skip the contract.
        for (const [operation, call] of [
            ['return', (iterator: any) => iterator.return(0)],
            ['throw', (iterator: any) => iterator.throw(new Error('boom'))],
        ] as const) {
            test(`${operation}() as the first call still enforces the precondition`, async () => {
                let evaluations = 0;

                @invariant(() => true)
                class Stream extends Contracted {
                    @demands(async () => { evaluations++; return false; }, { awaitPredicate: true })
                    async *gen(): AsyncGenerator<number> { yield 1; }
                }

                const error = await rejection(() => call((Stream.new() as Stream).gen()));

                nodeAssert.equal(error?.name, 'AssertionError', 'the contract failed, not the body');
                nodeAssert.equal(evaluations, 1, 'the call was checked before the traversal ended');
            });
        }

        test('an injected value re-enters the awaited precondition', async () => {
            const seen: number[] = [];

            @invariant(() => true)
            class Echo extends Contracted {
                @demands(
                    async ({ args: [injected] }) => {
                        await Promise.resolve();
                        seen.push(injected);

                        return injected >= 0;
                    },
                    { awaitPredicate: true },
                )
                async *gen(seed: number): AsyncGenerator<number, number, number> {
                    let value = seed;

                    while (value >= 0) {
                        const next: number = yield value;

                        if (next === undefined) return value;

                        value = next;
                    }

                    return value;
                }
            }

            const iterator = (Echo.new() as Echo).gen(1);

            nodeAssert.deepEqual(await iterator.next(), { value: 1, done: false });
            nodeAssert.deepEqual(await iterator.next(5), { value: 5, done: false });

            await nodeAssert.rejects(() => iterator.next(-1), {
                name: 'AssertionError',
                message: /@demands failed for Echo\.gen/,
            });
            nodeAssert.deepEqual(seen, [1, 5, -1], 'the call and each injected value were checked');
        });

        test('`for await` does not re-enter the precondition with `undefined`', async () => {
            let evaluations = 0;

            @invariant(() => true)
            class Stream extends Contracted {
                @demands(async () => { evaluations++; return true; }, { awaitPredicate: true })
                async *gen(): AsyncGenerator<number> { yield 1; yield 2; }
            }

            const collected: number[] = [];

            for await (const value of (Stream.new() as Stream).gen()) collected.push(value);

            nodeAssert.deepEqual(collected, [1, 2]);
            nodeAssert.equal(evaluations, 1, 'one call, one precondition');
        });

        test('a retried traversal decides the awaited precondition again', async () => {
            let attempts = 0;

            @invariant(() => true)
            class Stream extends Contracted {
                @rescue(({ args, retry }) => { retry(...args); }, { maxRetries: 1 })
                @demands(async ({ args: [seed] }) => { attempts++; return seed > 0; }, { awaitPredicate: true })
                async *gen(seed: number): AsyncGenerator<number> {
                    if (attempts === 1) throw new Error('first traversal fails');

                    yield seed;
                }
            }

            const collected: number[] = [];

            for await (const value of (Stream.new() as Stream).gen(1)) collected.push(value);

            nodeAssert.deepEqual(collected, [1]);
            nodeAssert.equal(attempts, 2, 'the retried traversal is checked like the first');
        });
    });

    describe('`@ensures`', () => {
        test('a satisfied awaited postcondition permits the step', async () => {
            @invariant(() => true)
            class Stream extends Contracted {
                public _count = 0;

                @ensures(
                    async ({ result, old }) => {
                        await Promise.resolve();

                        return old._count + 1 === result;
                    },
                    { awaitPredicate: true },
                )
                async *gen(): AsyncGenerator<number> {
                    this._count++;
                    yield this._count;
                }
            }

            const iterator = (Stream.new() as Stream).gen();

            nodeAssert.deepEqual(await iterator.next(), { value: 1, done: false });
        });

        test('an unsatisfied awaited postcondition rejects the step that yielded', async () => {
            @invariant(() => true)
            class Stream extends Contracted {
                @ensures(async () => false, { awaitPredicate: true })
                async *gen(): AsyncGenerator<number> { yield 1; }
            }

            await nodeAssert.rejects(
                () => (Stream.new() as Stream).gen().next(),
                { name: 'AssertionError', message: /@ensures failed for Stream\.gen/ },
            );
        });

        test('the exit invariant runs after the postcondition settles', async () => {
            const order: string[] = [];

            // The invariant is told when the postcondition has settled by a flag the
            // predicate sets, rather than by mutating the instance: a predicate is
            // shown a read-only view, so it cannot be the thing that records state.
            let settled = false;

            @invariant(() => {
                if (settled) order.push('invariant');

                return true;
            })
            class Stream extends Contracted {
                @ensures(
                    async () => {
                        await Promise.resolve();
                        order.push('ensures');
                        settled = true;

                        return true;
                    },
                    { awaitPredicate: true },
                )
                async *gen(): AsyncGenerator<number> { yield 1; }
            }

            await (Stream.new() as Stream).gen().next();

            nodeAssert.deepEqual(order.slice(-2), ['ensures', 'invariant']);
        });
    });

    test('a normalizing arm beside an awaited one is refused, because the arguments are already fixed', () => {
        nodeAssert.throws(() => {
            class Stream extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                @demands(schema(() => ({ value: [1] })), { normalize: true })
                async *gen(): AsyncGenerator<number> { yield 1; }
            }

            return Stream;
        }, /declares both awaitPredicate and normalize/);
    });

    test('overlapping requests are answered in the order they were issued', async () => {
        // The checks can each suspend, so two calls issued before the first settles
        // would otherwise interleave. A native async iterator advances synchronously on
        // `next()`, so its answers follow the request order; the wrapper must keep that.
        const seen: string[] = [];
        let release: () => void = () => { };

        @invariant(() => true)
        class Stream extends Contracted {
            @demands(async ({ args: [first] }) => {
                seen.push(`check:${first}`);

                if (first === 1) await new Promise<void>(resolve => { release = resolve; });

                return true;
            }, { awaitPredicate: true })
            async *gen(first: number): AsyncGenerator<unknown> { yield first; yield 'second'; }
        }

        const iterator = (Stream.new() as Stream).gen(1);
        const first = iterator.next();

        // Issued while the first is parked inside its precondition.
        const second = iterator.next(2);

        release();

        nodeAssert.deepEqual(await first, { value: 1, done: false });
        nodeAssert.deepEqual(await second, { value: 'second', done: false });
        nodeAssert.deepEqual(seen, ['check:1', 'check:2'], 'the second verdict waits for the first');
    });

    test('a rejected request does not poison the ones behind it', async () => {
        @invariant(() => true)
        class Stream extends Contracted {
            @demands(async ({ args: [count] }) => count > 0, { awaitPredicate: true })
            async *gen(count: number): AsyncGenerator<number> { yield count; }
        }

        const iterator = (Stream.new() as Stream).gen(-1),
            failing = iterator.next(),
            queued = iterator.next();

        await nodeAssert.rejects(() => failing, { name: 'AssertionError' });
        await nodeAssert.rejects(() => queued, { name: 'AssertionError' }, 'the next request meets the same precondition');
    });

    test('a normalized postcondition replaces the yielded value', async () => {
        const tagged = schema<unknown>(value => ({ value: `v:${String(value)}` }));

        @invariant(() => true)
        class Stream extends Contracted {
            @ensures(async () => true, { awaitPredicate: true })
            @ensures(tagged, { normalize: true })
            async *gen(): AsyncGenerator<number> { yield 7; }
        }

        nodeAssert.deepEqual(await (Stream.new() as Stream).gen().next(), { value: 'v:7', done: false });
    });

    test('an inherited normalization is refused when the feature became a generator', async () => {
        const tagged = schema<[number]>(value => ({ value: [Math.abs((value as [number])[0])] }));

        // The base declares the pair on an `async` method, where both options act. The
        // subclass redeclares the feature as a generator without an arm of its own, so
        // only the call site can see that the arguments are no longer replaceable.
        class Base extends Contracted {
            @demands(async () => true, { awaitPredicate: true })
            @demands(tagged, { normalize: true })
            async m(n: number): Promise<any> { return n; }
        }

        class Derived extends Base {
            override async *m(n: number): any { yield n; }
        }

        // The call returns the iterator, so the refusal is a throw from it: there is no
        // promise a caller could reject.
        nodeAssert.throws(
            () => (Derived.new() as Derived).m(-5),
            /declares both awaitPredicate and normalize/,
        );
    });

    test('an instance invalidated between the call and the first resume is repaired first', async () => {
        const state = { valid: true };
        let rescued = 0;

        @invariant(() => state.valid)
        class Stream extends Contracted {
            @rescue(({ args, retry }) => { rescued++; state.valid = true; retry(...args); })
            @demands(async () => true, { awaitPredicate: true })
            async *gen(): AsyncGenerator<number> { yield 1; }
        }

        const stream = Stream.new() as Stream;

        // Broken after the call, before the step that decides the precondition.
        state.valid = false;

        nodeAssert.deepEqual(await stream.gen().next(), { value: 1, done: false });
        nodeAssert.equal(rescued, 1, 'the handler repaired the instance the step would judge');
    });

    test('a failing entry invariant still reaches `@rescue`, as it does on every other boundary', async () => {
        const state = { valid: true };
        let rescued = 0;

        @invariant(() => state.valid)
        class Stream extends Contracted {
            @rescue(({ args, retry }) => {
                rescued++;
                state.valid = true;
                retry(...args);
            })
            @demands(async () => true, { awaitPredicate: true })
            async *gen(): AsyncGenerator<number> { yield 1; }
        }

        const stream = Stream.new() as Stream;

        state.valid = false;

        const step = await stream.gen().next();

        nodeAssert.deepEqual(step, { value: 1, done: false });
        nodeAssert.equal(rescued, 1, 'the entry invariant is the handler\'s to repair');
    });

    test('the entry invariant is checked on every resume, as it is on the synchronous path', async () => {
        @invariant(({ self }) => self._balance >= 0)
        class Ledger extends Contracted {
            public _balance = 10;

            @demands(async () => true, { awaitPredicate: true })
            async *payments(): AsyncGenerator<number> {
                this._balance -= 6;
                yield 6;
                this._balance -= 6;
                yield 6;
            }
        }

        const ledger = Ledger.new() as Ledger;
        const iterator = ledger.payments();

        nodeAssert.deepEqual(await iterator.next(), { value: 6, done: false });

        // The second segment leaves the invariant unsatisfied, and the resume that would
        // deliver it reports that instead of handing it over.
        await nodeAssert.rejects(() => iterator.next(), {
            name: 'AssertionError',
            message: /@invariant failed for Ledger/,
        });
    });

    test('a retried traversal re-checks the entry invariant before advancing', async () => {
        // The first segment breaks the invariant and then fails, and the handler retries
        // without repairing it. The retry is a new traversal, so its entry must be
        // checked; on the synchronous path `enter` is what does it, and the awaited path
        // must not skip it.
        const state = { broken: false };
        let runs = 0;

        @invariant(() => !state.broken)
        class Ledger extends Contracted {
            @rescue(({ args, retry }) => { retry(...args); }, { maxRetries: 1 })
            @demands(async () => true, { awaitPredicate: true })
            async *payments(): AsyncGenerator<number> {
                runs++;

                if (runs === 1) {
                    state.broken = true;
                    throw new Error('first traversal fails');
                }

                yield 1;
            }
        }

        await nodeAssert.rejects(
            () => (Ledger.new() as Ledger).payments().next(),
            { name: 'AssertionError', message: /@invariant failed for Ledger/ },
        );
        nodeAssert.equal(runs, 1, 'the retried body never started');
    });

    test('a traversal that declared nothing awaitable runs its checks in the step\'s own turn', async () => {
        // The synchronous helpers are what run when no arm asked to be awaited, so the
        // observable is that a postcondition answering with a promise is still refused
        // on this path: only a declaring arm is awaited, and a plain async generator
        // must not silently accept one.
        @invariant(() => true)
        class Stream extends Contracted {
            @ensures(() => Promise.resolve(true) as any)
            async *gen(): AsyncGenerator<number> { yield 1; }
        }

        await nodeAssert.rejects(
            () => (Stream.new() as Stream).gen().next(),
            /@ensures predicate #1 for Stream\.gen returned a Promise/,
        );
    });
});

describe('The option is refused where nothing can await it', () => {
    test('a synchronous feature refuses it at decoration time', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                m(): void { }
            }

            return Foo;
        }, /@demands cannot declare awaitPredicate on this feature/);
    });

    test('a getter and a setter refuse it at decoration time', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                get value(): number { return 0; }
            }

            return Foo;
        }, /@demands cannot declare awaitPredicate on a getter/);

        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                set value(_v: number) { }
            }

            return Foo;
        }, /@demands cannot declare awaitPredicate on a setter/);
    });

    test('a sync generator refuses it, naming the synchronous step', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(async () => true, { awaitPredicate: true })
                *gen(): Generator<number> { yield 1; }
            }

            return Foo;
        }, /a sync generator's `next\(\)` returns `\{ value, done \}` synchronously/);
    });

    test('`@invariant` refuses it', () => {
        nodeAssert.throws(() => {
            // The arm type refuses the promise, which is the first line of defence;
            // the decoration-time check is what a consumer without type checking meets.
            @invariant((async () => true) as any, { awaitPredicate: true })
            class Foo extends Contracted { }

            return Foo;
        }, /@invariant cannot declare awaitPredicate/);
    });

    test('a schema arm refuses it, because `validate` is synchronous', () => {
        nodeAssert.throws(() => {
            class Foo extends Contracted {
                @demands(schema(() => ({ value: [] })), { awaitPredicate: true })
                async m(): Promise<void> { }
            }

            return Foo;
        }, /@demands cannot declare awaitPredicate on a schema arm/);
    });

    test('an inherited declaration is refused at the boundary it cannot honour', () => {
        @invariant(() => true)
        class Base extends Contracted {
            @demands(async ({ args: [n] }) => n > 0, { awaitPredicate: true })
            async run(n: number): Promise<number> { return n; }
        }

        // A subclass may replace an `async` feature with a synchronous one; the
        // inherited metadata record carries the base's awaited arm, and this
        // boundary cannot wait for it.
        class Sub extends Base {
            override run(n: number): any { return n; }
        }

        const sub = Sub.new() as Sub;

        nodeAssert.throws(() => sub.run(1), /declared awaitPredicate but returned a Promise/);
    });

    test('`awaitPredicate: false` is accepted, because it asks for nothing', async () => {
        @invariant(() => true)
        class Foo extends Contracted {
            @demands(() => true, { awaitPredicate: false })
            async m(): Promise<void> { }
        }

        await (Foo.new() as Foo).m();
    });
});

describe('Without the option, an asynchronous predicate is refused', () => {
    test('on a synchronous feature, with the existing message', () => {
        class Foo extends Contracted {
            @demands(() => Promise.resolve(true) as any)
            method(): void { }
        }

        nodeAssert.throws(() => Foo.new().method(), {
            name: 'AssertionError',
            message: '@demands predicate #1 for Foo.method returned a Promise '
                + '(contract predicates must be synchronous); contract predicates must return a boolean',
        });
    });

    test('on an async feature, with the same message', async () => {
        @invariant(() => true)
        class Foo extends Contracted {
            @demands(() => Promise.resolve(true) as any)
            async m(): Promise<void> { }
        }

        await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
            name: 'AssertionError',
            message: '@demands predicate #1 for Foo.m returned a Promise '
                + '(contract predicates must be synchronous); contract predicates must return a boolean',
        });
    });

    test('a `@ensures` predicate is refused the same way', async () => {
        @invariant(() => true)
        class Foo extends Contracted {
            @ensures(() => Promise.resolve(true) as any)
            async m(): Promise<void> { }
        }

        await nodeAssert.rejects(() => (Foo.new() as Foo).m(), {
            name: 'AssertionError',
            message: '@ensures predicate #1 for Foo.m returned a Promise '
                + '(contract predicates must be synchronous); contract predicates must return a boolean',
        });
    });
});
