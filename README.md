# Decorator Contracts

[![Build](https://github.com/final-hill/decorator-contracts/workflows/Build/badge.svg?branch=master)](https://github.com/final-hill/decorator-contracts/actions?query=workflow%3ABuild%2FRelease)
[![npm version](https://badge.fury.io/js/%40final-hill%2Fdecorator-contracts.svg)](https://www.npmjs.com/package/@final-hill/decorator-contracts)
[![Downloads](https://img.shields.io/npm/dm/@final-hill/decorator-contracts.svg)](https://www.npmjs.com/package/@final-hill/decorator-contracts)

## Table of Contents

- [Introduction](#introduction)
- [Library Installation](#library-installation)
- [Node.js version](#nodejs-version)
- [Development](#development)
- [Usage](#usage)
- [Checked Mode](#checked-mode)
- [Assertions](#assertions)
- [Implies](#implies)
- [Iff](#iff)
- [Contracts are Hoare triples](#contracts-are-hoare-triples)
- [Contract failures](#contract-failures)
- [Naming an arm in a failure](#naming-an-arm-in-a-failure)
- [Encapsulation](#encapsulation)
- [Inspecting and serializing](#inspecting-and-serializing)
- [Asynchronous features](#asynchronous-features)
- [An awaited predicate](#an-awaited-predicate)
- [Internal calls are not contracted](#an-internal-call-runs-none-of-the-callees-contracts)
- [The closure of an invocation](#the-closure-of-an-invocation)
- [Invariants](#invariants)
- [Demands](#demands)
- [Ensures](#ensures)
- [Rescue](#rescue)
- [Standard Schema](#standard-schema)
- [Inspecting contracts](#inspecting-contracts)
- [Contracts and your test suite](#contracts-and-your-test-suite)
- [The order of assertions](#the-order-of-assertions)
- [The subject a predicate is called with](#the-subject-a-predicate-is-called-with)
- [Further Reading](#further-reading)

## Introduction

Decorator Contracts is a library that provides the ability to create and assign
Code Contracts to ECMAScript and TypeScript classes. This enables
enforcement of the
[Liskov substitution principle](https://en.wikipedia.org/wiki/Liskov_substitution_principle)
of [SOLID](https://en.wikipedia.org/wiki/SOLID)
and [Organized Panic](https://en.wikipedia.org/wiki/Exception_handling#Exception_handling_based_on_design_by_contract) to support
[Design By Contract™](https://en.wikipedia.org/wiki/Design_by_contract).

Note that the license for this library is [AGPL-3.0-only](https://www.gnu.org/licenses/agpl-3.0.en.html).
You should [know what that means](https://choosealicense.com/licenses/agpl-3.0/) before
using this. If you would like an exception to this license per section 7
[contact the author](mailto:michael.haufe@final-hill.com).

## Library Installation

The latest version:

`npm install @final-hill/decorator-contracts`

A specific version:

`npm install @final-hill/decorator-contracts@x.x.x`

For use in a browser (no build step) via [unpkg.com](https://unpkg.com/):

```html
<script type="importmap">
{
    "imports": {
        "@final-hill/decorator-contracts": "https://unpkg.com/@final-hill/decorator-contracts"
    }
}
</script>
```

Via [skypack.dev](https://www.skypack.dev/):

`<script type="module" src="https://cdn.skypack.dev/@final-hill/decorator-contracts"></script>`

## Node.js version

This library requires **Node.js 26 or later**, as declared in `engines.node`. It relies on decorator metadata and targets ES2024, so an older runtime will fail at class definition rather than at an obvious call site.

## Development

A [development container](https://containers.dev/) is provided, pinned to the same Node version CI uses:

```bash
# open the repository in the container, then
npm ci          # installed automatically on create
npm run build
npm test
```

`npm ci` honours the lockfile and fails if it disagrees with `package.json`, which is what CI runs. Running `npm install` locally can rewrite the lockfile and is the usual cause of a build that passes locally and fails in CI.

| Script | Purpose |
| --- | --- |
| `npm run lint` | Lint, failing on warnings; does not modify files |
| `npm run lint:fix` | Lint and autofix |
| `npm run typecheck` | Type-check the library and the test suite |
| `npm test` | Type-check, then run the tests |
| `npm run test:coverage` | Run the tests with coverage, writing `coverage/lcov.info` |

The test suite imports the package by name, so it exercises the built `dist/` output rather than the sources. `npm test` builds first for that reason; running a single test file directly requires an existing `dist/`.

## Usage

After installation, use the decorators directly on your class methods and properties. All contracted classes must extend `Contracted` and be instantiated using the static `.new()` method.

```typescript
import {
    Contracted, demands, ensures, invariant,
} from '@final-hill/decorator-contracts';

@invariant(({ self }) =>
    self.isEmpty() == (self.size == 0) &&
    self.isFull() == (self.size == self.limit) &&
    self.size >= 0 && self.size <= self.limit
)
class Stack<T> extends Contracted {
    private _implementation: T[] = [];
    private _size = 0;
    private _limit: number;

    constructor(limit: number) {
        super();
        this._limit = limit;
    }

    get limit() { return this._limit; }
    get size() { return this._size; }

    clear(): void {
        this._implementation = [];
        this._size = 0;
    }

    isEmpty(): boolean { return this._implementation.length == 0; }
    isFull(): boolean { return this._implementation.length == this.limit; }

    @demands(({ self }) => !self.isEmpty())
    @ensures(({ self, old }) =>
        !self.isFull() && self.size == old.size - 1)
    pop(): T {
        this._size--;
        return this._implementation.pop()!;
    }

    @demands(({ self }) => !self.isFull())
    @ensures(({ self, args: [item], old }) =>
        !self.isEmpty() &&
        self.top === item &&
        self.size === old.size + 1
    )
    push(item: T): void {
        this._size++;
        this._implementation.push(item);
    }

    get top(): T | undefined {
        return this._implementation.at(-1);
    }
}

const stack = Stack.new(3);
stack.push(1);
stack.push(2);
stack.pop();
```

## Instantiation: Using the Static `.new(...)` Method

Because this library uses JavaScript `Proxy` to enforce contracts, you **must** instantiate all classes that extend `Contracted` using the static `.new(...)` method (not with `new MyClass(...)`).

This is required so that the instance is wrapped in a Proxy and invariants are asserted immediately after construction. Direct use of the `new` keyword will throw an error.

## Checked Mode

Checked Mode controls whether the contracts (invariants, demands, ensures, and rescue) are evaluated at runtime, so a production build can skip the checking cost while development and tests keep it.

It is a coarse switch, not a re-entrancy mechanism: disabling it skips contract evaluation entirely, so a feature call and a field read look the same and no lifecycle starts. A body still runs on the instance itself, so it may mutate its own state exactly as it may with the checks on — the switch removes the checks, not the place the body runs.

**It is separate from encapsulation.** Encapsulation is the name rule: an external caller cannot assign, define, or delete a public property. It has its own switch, `[encapsulationMode]`. The two answer different questions — a test double may want the checks off while still refusing a write to a field it never declared, and a class may want the write protection without the checks.

By default both are enabled. Assign the static on a class to change it for that class and the subclasses that do not declare their own:

```typescript
import { checkedMode, Contracted, encapsulationMode } from '@final-hill/decorator-contracts';

class DataHolder extends Contracted {
    static [checkedMode] = false;          // skip the contracts
}

class OpenBox extends Contracted {
    static [encapsulationMode] = false;    // allow external writes, keep the contracts
}
```

The nearest declaration on the class chain wins, and each switch is resolved independently, so a subclass can re-enable what an ancestor disabled. A sibling or a base class that declares nothing is unaffected. Assigning on `Contracted` itself sets the default for every class that declares neither.

| | contracts on | contracts off |
| --- | --- | --- |
| **encapsulation on** | full enforcement | public writes still refused, no checks |
| **encapsulation off** | public writes allowed, checks still run on the write | neither |

Disabling encapsulation removes one verdict — whether the name may be written at all. It does not remove the write from the lifecycle: a permitted write is still an external mutation, so `@invariant` runs on entry and exit and a setter's `@demands` and `@ensures` describe it. Turning the contracts off is what removes the checks, in every quadrant.

**The switch is set on the class, never on an instance.** Assigning, defining, or deleting either symbol on an instance raises a `TypeError`, including when both switches are off — a switch a caller can set is a guarantee a caller can remove.

The switch is read on every trap rather than captured at construction, so a class assigned during a test affects instances that already exist.

One approach to managing this is to leverage environment variables. For example, you can interrogate `NODE_ENV` to decide the default:

```typescript
Contracted[checkedMode] = process.env.NODE_ENV === 'development';
```

### Interaction with `@rescue`

`@rescue` is one of the contracts, so disabling the contracts disables it: the body's own error reaches the caller and no handler runs. This is deliberate — a handler exists to translate and repair a contract failure, and with no contract failure to report there is nothing for it to act on.

Note that a `@rescue` handler cannot observe a failed `@demands` at all, whatever the switch says: a rejected precondition never enters a body. See [What a `@rescue` observes](#what-a-rescue-observes).

## Assertions

Use the `assert` function for inline assertions:

```typescript
import { assert } from '@final-hill/decorator-contracts';

function avg(xs: number[]): number {
    assert(xs.length > 0, 'The list can not be empty');
    return xs.reduce((sum, next) => sum + next) / xs.length;
}
```

If you are using TypeScript, `assert` will also assert the type of the condition:

```typescript
let str: any = 'foo';

str.toUpperCase(); // str is any

assert(typeof str == 'string');

str.toUpperCase(); // str is now a string
```

**`assert` should not be used for validating arguments**

Use the `@demands` decorator for this purpose.

### Raising your own error type

`assert` raises an `AssertionError` by default. A third argument supplies the
constructor it calls instead, so a refusal can be the type an application's error
boundary already branches on:

```typescript
import { assert } from '@final-hill/decorator-contracts';

class NotFoundException extends Error {
    override name = 'NotFoundException';
}

const findUser = (id: number): { name: string } | undefined =>
    id === 1 ? { name: 'ada' } : undefined;

const user = findUser(1);

assert(user, 'User with id 1 not found', NotFoundException);

user.name; // narrowed; no non-null assertion and no second check
```

Only the message is passed to the constructor, so a constructor whose second
argument is optional — an error carrying a `code`, say — satisfies the parameter
and builds an error with that argument unset. One that *requires* a second
argument is a compile error, because nothing here could supply it. The parameter
is a constructor and not a factory: a class and a bound constructor are accepted,
while a plain `(message) => Error` arrow or a `function` declaration is not,
because a call signature is not a construct signature and `new` is what raises
the error.

The contracts need nothing new here. `@demands`, `@ensures`, and `@invariant`
already take an [`onViolation`](#raising-a-typed-error-with-onviolation) factory,
which is handed the structured violation. `assert` has no violation to report, so
a constructor is the whole of what it needs.

## Implies

When defining predicates it is a common use case to encode [material implication](https://en.wikipedia.org/wiki/Material_conditional):

```typescript
import { implies } from '@final-hill/decorator-contracts';

implies(weather.isSunny, person.visitsBeach);
// Logically equivalent to: !weather.isSunny || person.visitsBeach
```

Both functions always return a `boolean`, even when an operand is not a boolean: a truthy object is coerced rather than passed through. Their parameters are `boolean` as well, so a typed non-boolean operand does not compile. The coercion therefore decides only what a value means when it reached the helper past the type system — typed `any`, or plain JavaScript — where a truthy operand answers `true` instead of being named:

```typescript
@invariant(({ self }) => implies(true, self._entry))   // passes: the object is truthy
class CacheEntry extends Contracted {
    public _entry: any = { loaded: false };            // `any`: the operand type is not checked
}
```

A contract names a non-boolean *result*, but it cannot inspect an operand, so state a contract through a helper only when both operands are already booleans, and write the comparison when you want the operand itself checked.

Use these combinators to state a **relationship between two properties**, which is what an invariant and a precondition are. Do not use one in place of a postcondition's target-state conjunction: it weakens the obligation. A body that does nothing satisfies `iff(self.onHold, !self.available)` and `implies(!self.available, self.onHold)`, while `self.onHold && !self.available` rejects it.

## Iff

When defining predicates it is a common use case to encode [if and only if](https://en.wikipedia.org/wiki/Logical_biconditional):

```typescript
import { iff } from '@final-hill/decorator-contracts';

iff(person.hasTicket, person.ridesTrain);
// Logically equivalent to: implies(p, q) && implies(q, p)
```

It returns a `boolean`, coerces a non-boolean operand, and must not stand in for a postcondition's target-state conjunction — all three stated under [Implies](#implies), which applies to both.

## Contracts are Hoare triples

A contract describes the **observable boundary** of a feature, in the sense of a [Hoare triple](https://en.wikipedia.org/wiki/Hoare_logic):

$$\{P\}\; C\; \{Q\}$$

`@demands` is $P$, `@ensures` is $Q$, and the feature body is $C$. Nothing inside $C$ is constrained: a body may assign to its own properties, including public ones, and may call its own features without re-entering the contracts. Correctness is the obligation that $P$ and $Q$ hold at the boundary, with the invariant additionally holding on entry and exit.

This is why there is no need to police what a body does to itself. If a body leaves the object in an invalid state, `@invariant` rejects it on exit. If it produces the wrong result, `@ensures` rejects it. Attempting to enforce correctness *inside* $C$ as well would mean the same guarantee twice, at the cost of forbidding legitimate intermediate states.

$C$ is the whole invocation, not only the statements written in it: an internal call to another feature of the same instance is part of $C$, so the callee's $P$ and $Q$ are not asserted and nothing may be assumed of its result. The caller's own $Q$ and the invariant both bracket $C$ end to end, so both observe whatever an internal call did to the instance.

A verifier composes across a call inside $C$ by inlining the callee's triple, which leaves the author two obligations: establish the callee's $P$, then assume its $Q$. A runtime check discharges neither. It has no call site to inspect, because a body holds the raw target and an internal call is a direct function call with no trap, and it cannot test that the caller's $P$ implies the callee's. Both obligations therefore remain the author's. [Which shape to use](#which-shape-to-use) is where a class is arranged so that the arm which runs belongs to the feature the caller invoked.

## Contract failures

A failed contract throws an `AssertionError`. Its `name` is `AssertionError` regardless of how the bundle was minified, and its message names the contract, the feature, and the predicate(s) that failed:

```text
@ensures failed for Account.withdraw (1 of 2 predicates unsatisfied: predicate #2: (self,[amount],old)=>self.balance===old.balance-amount). A postcondition was not satisfied after the feature ran.
```

The predicate text is whatever the predicate's `toString()` returns, which is minified in a bundled build. The structured `violation` below is the reliable way to identify a failure. The class name in `violation.className` and in the message is likewise the build's output unless the class declares one — see [Naming a class in a failure](#naming-a-class-in-a-failure).

The error also carries a `violation` property so callers can react without parsing the message:

```typescript
import { AssertionError } from '@final-hill/decorator-contracts';

try {
    account.withdraw({ amount: 500 });
} catch (error) {
    if (error instanceof AssertionError && error.violation?.contract === '@demands') {
        // a precondition failed; the feature was never entered
    }
}
```

`violation` has the shape:

```typescript
interface ContractViolation {
    contract: '@invariant' | '@demands' | '@ensures';
    className: string;
    feature?: string;        // absent for `@invariant`
    failedIndices: number[]; // positions in the contract's composition list
    thrownIndices?: number[]; // the failing arms that threw, in evaluation order
    thrown?: string[];       // what they threw, described, aligned with `thrownIndices`
    predicates: string[];    // source text, aligned with `failedIndices`
    failedArms?: Array<{     // populated on every failure the library raises
        index: number;       // the arm's position in the composition list
        name?: string;       // absent when the arm declared none
        predicate: string;   // the same text `predicates` carries
    }>;
}
```

`@demands` composes as an OR of ANDs — arms of one class are ANDed and the classes are ORed — so a failure lists **every** arm whose class conjunction could not hold, because any one of them could have admitted the call. `@ensures` and `@invariant` are AND-composed, so a failure lists only the arms that broke.

An `AssertionError` raised by `assert()` itself has no `violation`, and supplies
none of the fields above. An error the caller's own constructor builds is not an
`AssertionError` at all and carries nothing the library adds — see
[Raising your own error type](#raising-your-own-error-type).

### Naming an arm in a failure

`failedIndices` are positions in the contract's composition list, which a handler does not receive, and `predicates` is source text a build may rewrite. Each entry of `failedArms` carries its own `index` and `predicate`, so nothing has to be zipped by position, plus `name` when the arm declared one:

```typescript
import {
    Contracted, demands, type ContractViolation, type DemandsSubject,
} from '@final-hill/decorator-contracts';

class PermissionDenied extends Error { override name = 'PermissionDenied'; }

class Note extends Contracted {
    protected _body = '';
    protected _tier = 'guest';

    @demands(({ self }: DemandsSubject<Note>) => self._tier === 'contributor', {
        name: 'tier',
        onViolation: (violation: ContractViolation) => {
            // `failedIndices` indexes a list this handler never receives, and the
            // source text is rewritten by a build. The name survives both.
            const named = (violation.failedArms ?? []).map(arm => arm.name);

            if (named.includes('tier')) return new PermissionDenied('not a contributor');

            return new PermissionDenied('row refused');
        },
    })
    read(_id: string): string { return this._body; }
}
```

The handler is declared once, on the base feature, and still receives a subclass's failure — which is why the name has to be on the record rather than looked up from the class the handler closed over.

A name is the key to branch on, and it survives a build because it is the author's string. It is also the only way to tell **schema** arms apart: two providers can describe an arm identically — `Standard Schema (vendor: acme, version: 1)` — so their text cannot.

A name is **per arm**, and unique among the arms a feature evaluates, inherited ones included; a duplicate is refused where it is written. It is reported in the failure message too, as `predicate #2 'tier':`, so a reader of the message alone can tell which declaration it was.

`@invariant` accepts a name as well, and there it matters most: a class-level failure has no `feature`, so the name is what distinguishes one invariant from another when a class declares several.

An arm that declares no name reports `undefined` for it. Every failure the library raises carries the array; a violation you assemble by hand may omit it, which is why the field is optional.

### Naming a class in a failure

`className` is read from the constructor, so it is only as stable as the name the build emitted. Without minification that is the class's name. With it, it degrades: a minifier is free to rename the class, and the standard decorator lowering wraps a decorated class in an immediately invoked arrow that returns a **class expression**, which a compressor may leave anonymous outright. The message then reads:

```text
@demands failed for .withdraw (1 of 1 predicate unsatisfied: ...)
```

There is no earlier moment with a better name. The class object is created once, and a class decorator observes the same name the violation would report later, so capturing it at decoration time cannot improve it. A declaration is the only signal that survives a build:

```typescript
import { contractName, Contracted, demands } from '@final-hill/decorator-contracts';

class Cart extends Contracted {
    static [contractName] = 'Cart';

    @demands(({ args: [quantity] }) => quantity > 0)
    withdraw(quantity: number): number { return quantity; }
}
```

Every failure that names the class uses the declaration: `violation.className`, the message, a non-boolean predicate diagnostic, and the "returned a promise but is not declared `async`" message. An empty or non-string declaration falls back to the constructor name, so a mistyped one cannot produce the empty label above. A declaration that throws falls back the same way, because a name is read on the way to reporting a failure and must not become the error the caller receives instead of it.

Set it on the class, as with the enforcement switches: it is read from the constructor, so an instance write has no effect. The lookup is made once per contract that has arms to label, so a class with none of them never pays for it.

**A name is declared, not inherited**, which parts company with `[checkedMode]` and `[encapsulationMode]`. Those inherit because they answer how a class *behaves*, and a subclass that says nothing about behaviour should behave like its base. A name answers who the class *is*, so applying the base's name to a subclass would report a failure in `Base` when it happened in `Derived`. A subclass that wants a stable name declares one.

The **feature name is unaffected**, because it is not a name lookup: `@demands` receives `ctx.name`, which the lowering emits as a string literal in the decorator context, and a minifier does not touch it.

If a declaration is not an option, a `keepNames` setting keeps the constructor name intact and nothing else is needed:

- `esbuild`: `keepNames: true`
- `terser`: `keep_classnames` is not sufficient on its own, because compression inlines the class expression and drops the name. Also set `compress: { keep_classnames: true }`, or disable compression.

Neither setting reaches the feature names, which never needed help. Exclude the library and the decorator lowering helpers from property mangling (`mangle.properties`), which renames the context and descriptor fields the lowering reads.

### A predicate that throws is a failed predicate

A predicate that throws has answered *no*. It has not withdrawn the other arms, so evaluation continues and a later arm can still permit the call. This is what makes the cross-class OR hold: a subtype may weaken a precondition, and an arm that throws must not be able to deny a call a sibling class allows.

```typescript
class Base extends Contracted {
    @demands(({ args: [x] }) => { if (x !== 42) throw new Denied(); return true; })
    method(x: number): number { return x; }
}

class Sub extends Base {
    @demands(({ args: [x] }) => x === 7) // a legal weakening arm
    override method(x: number): number { return x; }
}

Sub.new().method(7); // permitted: the second arm holds, so the first arm's throw is moot
```

When **every** arm fails and at least one of them threw, that thrown value is raised in place of the `AssertionError`, so a typed error reaches the caller. The **first arm that threw** decides which value that is. The structured violation is still attached to it, non-enumerable, so `error.violation` describes the contract the same way it does for a verdict; the underlying `AssertionError`, whose message names every unsatisfied arm, travels as `error.cause`:

```typescript
try {
    Sub.new().method(1); // both arms fail
} catch (error) {
    error instanceof Denied;            // true; the typed error, not an AssertionError
    error.violation.contract;           // '@demands'
    error.violation.thrownIndices;      // [0]
    error.cause.message;                // names every arm, marking the one that threw
}
```

The record describes each thrown value rather than holding it, because `ContractViolation` is otherwise plain data that a caller logs and serialises; the value itself is the error in their `catch`.

A thrown primitive is raised unchanged, since it has nowhere to carry the violation. A `TypeError` from inside a predicate — a bug rather than a decision — keeps its own class, so a caller's `catch` still branches on the bug rather than on a contract failure.

An error the contract did not create is never damaged: a frozen or non-extensible one is raised without the annotation, and a `cause` the consumer set is left alone. A contract's own `cause` never replaces one.

### Raising a typed error with `onViolation`

A predicate must not throw, so a typed error cannot be raised from inside one. `@demands` and `@ensures` therefore accept an `onViolation` factory on their options, which runs **once, after every arm has failed**, and its result is what the caller receives:

```typescript
import { Contracted, demands, type ContractViolation, type DemandsSubject } from '@final-hill/decorator-contracts';

class PermissionDenied extends Error {
    override name = 'PermissionDenied';

    constructor(message: string, readonly violation?: ContractViolation) {
        super(message);
    }
}

class Account extends Contracted {
    private _balance = 0;

    @demands(({ self }: DemandsSubject<Account>) => self._balance > 0, {
        onViolation: violation => new PermissionDenied('insufficient funds', violation),
    })
    withdraw(): void {
        this._balance--;
    }
}
```

The factory receives the full `ContractViolation`, which is the machine-readable record of a failure. That is why the option takes a factory rather than a bare error constructor: an error boundary or a metadata-driven test needs `failedIndices`, `thrownIndices`, and the schema `issues`, and a constructor called without the violation would discard them.
The factory's second argument, `thrownValues`, holds the values the arms threw, in the order `thrownIndices` reports. The record only describes a thrown value as a string — `"Error: <msg>"` — which cannot tell a `NotFoundException` from a `MismatchException`; the values can:

```typescript
import { Contracted, demands, type DemandsSubject } from '@final-hill/decorator-contracts';

class NotFoundException extends Error { }
class MismatchException extends Error { }
class InvalidWorkflowStateException extends Error { }

class Sessions extends Contracted {
    _state = 'open';

    @demands(({ self }: DemandsSubject<Sessions>) => {
        if (self._state === 'absent') throw new NotFoundException('no such session');
        if (self._state === 'removed') throw new MismatchException('session removed');

        return self._state !== 'closed';
    }, {
        onViolation: (_violation, thrownValues) => {
            for (const refusal of thrownValues) {
                if (refusal instanceof NotFoundException) return refusal;
                if (refusal instanceof MismatchException) return refusal;
            }

            // No arm threw, so the refusal was a verdict.
            return new InvalidWorkflowStateException('not workable');
        },
    })
    work(_id: string): string { return 'ran'; }
}
```

Use it when one arm can refuse in several ways. An arm that returned `false` contributes nothing, so the array is empty when no arm threw — test `thrownValues.length` rather than `violation.thrownIndices`, which is absent in that case. When the arms already tell the outcomes apart — one arm per outcome, named with `name` — `thrownIndices` is enough and the second argument is unused.

The returned error carries the violation as `violation` and the `AssertionError` naming every unsatisfied arm as `cause`, both non-enumerable. A factory may supply its own `violation` and `cause`; those are kept, so an error that records what actually went wrong underneath keeps its record. The factory must return an object, since a primitive has nowhere to hold either field — that is reported as a `TypeError` naming the contract and feature, with the contract failure as its `cause`.

**Precedence across arms.** Scope is per contract, not per arm: there is no case where two arms of one contract need different error types, and per-arm would make precedence meaningless. When several arms declare a factory, the one belonging to the **first arm evaluated** decides — the same rule that makes the first passing arm decide a normalized value. Arms evaluate in the contract's composition order, so a decorator written last in source is evaluated first, and inherited arms come before a subclass's own. An arm that declares no factory defers to the next.

**When an arm also throws.** The factory still decides. A declared factory is the caller's explicit choice of error type, and it is given `thrownIndices`, `thrown`, and the values themselves, so preferring it loses nothing. Without a factory, a thrown value is raised in place of the `AssertionError` when every arm failed, so a `false` arm and a throwing arm report different error classes; the factory is what collapses them onto one type.

**`@ensures` vs `@invariant`.** `@ensures` accepts the option on the same terms, with one difference: when the body also leaves the instance invalid, the invariant failure is what the caller receives and the factory's error travels as its `cause`, because a broken instance is the state that has to surface. `@invariant` **refuses the option at decoration time**, because an invariant failure is what a `@rescue` handler must be able to recognise in order to repair the instance. Use a `@rescue` handler there instead — it observes a failure a feature raised and can raise a typed error of its own.

That route covers the entry and exit checks only. The invariant checked at `Contracted.new()` is outside every handler, so a class whose initial state violates an invariant reports an untyped `AssertionError`.

`checkedMode` disables the factory along with the contract, since a contract that does not run cannot fail.

## Encapsulation

Encapsulation governs the **external surface**. Public property assignment is forbidden from outside a contracted class, so a caller cannot mutate state without a postcondition to catch it. All interactions must go through a method or getter/setter, and only properties starting with `_` (conventionally private) can be assigned to after construction.

```typescript
class Example extends Contracted {
    _private = 1; // Allowed
    publicProp = 2; // Not allowed from outside
}
```

The boundary begins *after* construction. A constructor runs before the instance is proxied, so its assignments — to public properties included — are unrestricted. That is deliberate: field initialisers and `Object.assign(this, ...)` are ordinary ways to establish initial state, and the invariant evaluated at the end of `Contracted.new()` is what validates the result.

```typescript
class Example extends Contracted {
    publicProp = 2;             // allowed: field initialiser
    constructor() {
        super();
        this.publicProp = 3;    // allowed: still inside construction
    }
}
```

An external write to a public property raises a `TypeError`:

```typescript
const example = Example.new();

example.publicProp = 3; // TypeError
```

A feature body is $C$ and is **not** subject to this rule. It runs against the instance directly, so internal state — public or private — is its own business:

```typescript
class Example extends Contracted {
    publicProp = 1;

    update(): void {
        this.publicProp = 2; // allowed; `@ensures` and `@invariant` are the guarantee
    }
}
```

A method calling another method of the same instance likewise does not start a second contract lifecycle. The enclosing invocation owns the assertions, so the invariant is evaluated once on entry and once on exit regardless of how many internal accesses the body performs.

One consequence: a body that leaks `this` outward — passing it to a callback, storing it in a module-level variable, or returning it — hands out a reference that bypasses the traps. Do not do that; expose an explicit API instead.

### An internal call runs none of the callee's contracts

Replacing a guard call with a contract does not widen coverage: it **turns the check off** at every internal call site.

```typescript
import { Contracted, demands } from '@final-hill/decorator-contracts';

class Range extends Contracted {
    @demands(({ args: [x] }) => x > 0)
    inner(x: number) { return x; }

    outer(x: number) { return this.inner(x); }
}

Range.new().outer(-1);   // -1, and no error: `inner`'s @demands never ran
```

Every contract on `inner` is skipped this way — `@demands`, `@ensures`, and the `@invariant` around it. Only `outer` is a boundary, so only `outer` is checked, and it returns whatever `inner` produced.

The mechanism is that a feature body runs against the **raw** instance, not the proxy (see above), so `this.inner(…)` reaches the undecorated function directly.

### Why the body gets the raw instance

Handing the body the proxy instead would contract the internal call, which sounds like strictly more checking. It is not available, and the reason is not a preference about cost.

**A predicate is evaluated inside a trap, so its view must not start a lifecycle.** `@invariant(({ self }) => self.value >= 0)` reads `self.value` on every evaluation — twice for one getter read. A predicate therefore receives a purpose-built read-only proxy, not the instance's lifecycle proxy: reading through it is an ordinary property access, while assignment, deletion, and definition are refused. A feature body receives the raw target for the same reason — its internal accesses are not feature boundaries — and the two together are what keep one invocation to one lifecycle.

**The alternative also changes what the contract is about.** `{ P } C { Q }` treats `C` as unconstrained. If `C` ran other features' contracts, `outer`'s postcondition would be asserted over a composition of `inner`'s pre- and postconditions; a failure would name `inner` while `outer` is what the caller invoked, and the caller has no way to act on it.

**And it would make two ordinary shapes impossible.** A lenient façade delegating to a stricter core is a boundary today — a `@demands` of `x > 0` on `read` reaching a core requiring `x > 100` accepts `read(50)`, and the façade's arm runs exactly once. So is recursion: `down(n - 1)` is one lifecycle for the entry call. Contracting the internal call rejects the first and re-evaluates the invariant per frame for the second.

The cost of the rule is per call rather than per internal access: three internal calls to contracted features measure **2** invariant evaluations, not 4 or 6.

### The cross-instance case is checked

A call on a **different** instance is a boundary, because the callee is reached through that instance's proxy. The same class, both directions:

```typescript
class Range extends Contracted {
    @demands(({ args: [x] }) => x > 0)
    inner(x: number) { return x; }

    viaThis(x: number) { return this.inner(x); }        // `this` is raw: unchecked
    viaPeer(peer: Range, x: number) { return peer.inner(x); }   // peer is a proxy: checked
}

const range = Range.new();

range.viaThis(-1);           // -1
range.viaPeer(range, -1);    // @demands failed
```

The second line fails even though `peer` is the same object, because what decides is whether the reference reaches the proxy, not whether the instances are equal. The rejection crosses the boundary as a throw into the calling feature's body, so the calling feature's `@rescue` observes it. A failure in the callee's own body runs the callee's handler first, on the callee's lifecycle; a failed `@demands` consults no handler at all, for the reason given under [What a `@rescue` observes](#what-a-rescue-observes).

### Which shape to use

The rule the two shapes below satisfy is worth stating on its own, because a class is designed around it:

> Every feature a caller names must satisfy its own requirement. A requirement on a feature reached only from inside a body is not evaluated, so the verb above it has to carry it.

Only the feature the caller invoked has a $P$ that runs. Its $C$ is the whole transitive closure of the invocation — every internal access and every internal call — and $P$ and $Q$ describe exactly that closure. A requirement written on a feature that only $C$ reaches is therefore written where nothing evaluates it, and the stricter it is the more it misleads: the verb it sits under admits the call on its own arm, reaches the member, and the member's narrower arm never runs. [The closure of an invocation](#the-closure-of-an-invocation) works that case through.

The choice of name decides what a member can carry, and that is what makes this harder than it looks. `private` and `protected` are erased by the compiler, so the proxy wraps those methods like any other and an arm on one **is** evaluated whenever a reference reaches the proxy — `(instance as any).member` and `peer.member` both run it — while `this.member` inside a body does not. A `_`-prefixed member is refused by the decorator outright, so it can carry no contract at all; the `_` convention is also the only visibility the runtime can see, since `context.private` is true for a native `#private` member alone.

So there is no member that is both internal-only and contracted. Shared work is either `_`-prefixed and unguarded, or it is a boundary that needs its own arm.

A public feature that calls another therefore needs one of two shapes. Both are correct; they trade a redundant declaration against a longer call chain.

**Every public verb declares its own arm.** The delegating verb declares the guard it would otherwise rely on the callee for, so the check is redundant by design:

```typescript
class Repository extends Contracted {
    @demands(({ args: [id] }) => id.length > 0)
    read(id: string): unknown { return { id }; }

    @demands(({ args: [id] }) => id.length > 0)   // redundant, and the point
    describe(id: string): unknown { return this.read(id); }
}
```

This is the shape to reach for when a verb is cheap to describe and the precondition is short. The duplication is a property of the boundary rather than an accident, so it does not drift for the edge it authorises: the call it makes inward is the computation it already permitted. It is not a copy of `read`'s arm, though. Strengthening `read` later leaves `describe` admitting what `read` no longer would, so the two are reviewed together.

**A public verb is a guard plus a delegation to a shared implementation method.** The guarded work lives in one place, and each public entry point guards it:

```typescript
class Repository extends Contracted {
    @demands(({ args: [id] }) => id.length > 0)
    read(id: string): unknown { return this.query(id); }

    @demands(({ args: [id] }) => id.length > 0)
    describe(id: string): unknown { return this.query(id); }

    /** Guarded too: a caller can reach it, because its name does not start with `_`. */
    @demands(({ args: [id] }) => id.length > 0)
    query(id: string): unknown { return { id }; }
}
```

The `query` method carries its own arm because it is reachable: its name does not start with `_`, so `report.query(id)` is a boundary. An undecorated `query` would be an unguarded public path to exactly the work the verbs guard. A member named `_query` cannot be decorated at all — the decorator refuses the name — so it is unguarded by construction; that is the one way to keep shared work out of the contract surface.

Neither shape is checked by the library. `getContractMetadata` can show that a feature **declares** an arm, but nothing at runtime observes whether that arm covers what the body reaches, because the body holds the raw target and an internal call is a direct function call with no trap to see. The closure is a review obligation on the class, and a structural test can only report declarations a class is missing.

A third option removes the obligation rather than reviewing it: put the feature that carries the requirement on a collaborator instance instead of on `this`. A reference that reaches a proxy is a boundary, so the callee's own arm runs; see [the cross-instance case](#the-cross-instance-case-is-checked).

### The closure of an invocation

Write a requirement on each verb a caller can invoke, and give the work they share its own arm too:

```typescript
import { Contracted, demands } from '@final-hill/decorator-contracts';

class Report extends Contracted {
    public _rows = 0;

    @demands(({ args: [rows] }) => rows > 0 && rows <= 100)
    summarize(rows: number): number { return this.count(rows); }

    @demands(({ args: [rows] }) => rows > 0 && rows <= 100)
    preview(rows: number): number { return this.count(rows); }

    /** Guarded, because `report.count(rows)` is a boundary like any other. */
    @demands(({ args: [rows] }) => rows > 0)
    count(rows: number): number { return this._rows + rows; }
}
```

Each of the three is a verb a caller can name, so each declares what it requires. The two verbs repeat the limit because they are the entry points a caller reads; `count` states the weaker requirement it actually needs, and a call through `summarize` never evaluates it. That redundancy is the same one the first shape accepts, and it is what makes every external path guarded rather than only the paths the author had in mind.

Leaving `count` undecorated is correct only if the weaker requirement is all that ever applies — the verbs' arms already permitted the work on the path they took — and it leaves `report.count(-5)` unguarded. If that must not happen, name it `_count` and accept that it cannot be decorated at all.

The shape that does not hold is a narrower requirement on a member another verb reaches:

```typescript
class Report extends Contracted {
    public _rows = 0;

    @demands(({ args: [rows] }) => rows <= 100)
    summarize(rows: number): number { return this.detail(rows); }

    @demands(({ args: [rows] }) => rows <= 10)
    detail(rows: number): number { return rows * 2; }
}
```

`summarize(50)` is entered through the proxy and its own arm runs, and `rows <= 100` is enough to enter it. The body then reaches the raw target, where `detail` is the undecorated function. The `rows <= 10` arm is registered, is reported by `getContractMetadata`, and is skipped on every edge inside the class. It runs only when `detail` is reached through a proxy: from outside, as `report.detail(50)`, or on another instance, as `peer.detail(50)`. A limit that holds for one reference and not the other is not a limit, and a reader of the declaration has no way to see which one they were given.

What brackets a body is the caller's own arm and the invariant, because both are evaluated around the invocation rather than the call. A requirement the class can state over its own state therefore belongs in the invariant, where no internal call can step around it:

```typescript
import { Contracted, demands, invariant, rescue } from '@final-hill/decorator-contracts';

@invariant(({ self }) => self._pending <= self._limit)
class Buffer extends Contracted {
    public _limit = 10;
    public _pending = 0;

    @demands(({ args: [n] }) => n > 0)
    @rescue(({ self }) => { self._pending = 0; })
    write(n: number): void { this.append(n); }

    /** Undecorated: the invariant bounds whatever it leaves behind. */
    append(n: number): void { this._pending += n; }
}
```

Two `write(6)` calls each satisfy `@demands`, and the second one passes its entry invariant — six is within the limit. The body then reaches `pending = 12`, and the exit invariant rejects it. A `@demands` of `self._pending + n <= self._limit` on `append` would have caught the same thing and would never have run. That is why a state-expressible requirement is better stated as an invariant than as a precondition on the member.

The handler is not decoration. A rejected exit invariant does not undo the write: the instance is left in the state the body produced, and because every later invocation checks the invariant on entry, `write(1)` after this rejection fails at its own boundary until something repairs the state. The `@rescue` is what makes the example usable again, and it runs because an invariant failure is one of the failures a handler observes — see [what a `@rescue` observes](#what-a-rescue-observes).

The remaining case is a requirement no state records, because the instance is identical either way. No contract can see one. State it in the body of the feature that performs the work — a body always runs, so a guard inside it covers every caller, which is the one check an internal call cannot skip — or put that feature on a reference that reaches a proxy, as above.

### The declaration still reads as enforcement

The consequence that follows from all of this is that `@demands` on a feature reached only internally declares an obligation nothing enforces, and the library cannot refuse it at the point it is written. Every other contract in this library refuses a declaration it cannot honour — `normalize` on a predicate arm, `normalize` on `@invariant`, `allowWeakening` on an AND-composed contract — because a declaration that cannot act reads as an intention that is in force when it is not. This is the one case where the check would have to see a call, and a decorator is handed the element and a context, never the body.

A runtime warning cannot close it either. The body holds the raw target, so `this.inner(x)` is a direct function call with no trap to observe it, and making the body's `this` an observing proxy would fire on the redundant-arm shape above, which is correct code.

So the rule is a review question about your class rather than something the compiler or this library can check: a member that another verb reaches needs the arm on the verb a caller actually invokes, and needs it on itself if a caller can name it too. [The closure of an invocation](#the-closure-of-an-invocation) works through what that costs when the requirement on the member is narrower than the one on the verb above it.

The decorator cannot refuse a contract on a `private` or `protected` member, because it never sees the modifier; a check keyed on it would also refuse the public member it is indistinguishable from. That is why the same rule covers both names: write work that only the class calls as an undecorated `_`-prefixed member, where the decorator *can* refuse, and leave the guard on the public verb.

### Deletion

Deletion is an external mutation, so it follows exactly the same rule as assignment: `_`-prefixed properties may be deleted, public properties may not, and the invariant is evaluated around the deletion.

| Expression | Result |
| --- | --- |
| `delete example._private` | allowed |
| `delete example.publicProp` | `TypeError` |
| `delete example.nonexistent` | `TypeError` (the name is not `_`-prefixed) |

The last row surprises people, but it is the same rule `set` applies to an assignment of a property that does not exist: the restriction is on the *name*, not on whether the property is present. Once checked mode is disabled the proxy steps aside and `delete` behaves as it does on a plain object.

### Property definition

Defining a property is the same kind of external mutation as assigning one, so it follows the same rule: only `_`-prefixed names may be defined, and `Object.defineProperty`, `Reflect.defineProperty`, and `Object.defineProperties` are all intercepted.

This matters because definition can do more than assignment. Redefining a public field escapes the postcondition that would have caught the change, and replacing a contracted **method** routes callers around its `@demands` and `@ensures` entirely:

```typescript
const example = Example.new();

Object.defineProperty(example, 'publicProp', { value: 3 }); // TypeError
Object.defineProperty(example, 'guard', { value: () => 1 }); // TypeError
```

A **prototype setter does not authorise defining the same name**, unlike assignment. Assignment invokes the setter, which is the sanctioned route; defining an own property shadows the accessor instead of invoking it, so it is refused.

Two operations remain available for every property name, because neither changes nor shadows state:

| Expression | Result |
| --- | --- |
| `Object.freeze(example)` | allowed (seals each existing property) |
| `Object.seal(example)` | allowed |
| `Object.preventExtensions(example)` | allowed (no property definition involved) |

Once an instance is frozen, a write it cannot accept **throws**, rather than being reported as a successful assignment.

### Replacing the prototype

`Object.setPrototypeOf` and `Reflect.setPrototypeOf` throw. A replacement changes which descriptors a feature resolves to, which would leave the instance running methods that do not match the contracts it reports.

## Inspecting and serializing

A contracted instance holds its state in `_`-prefixed properties, so the two ways of turning an instance into something printable behave differently on purpose: one shows a developer everything, and the other publishes a shape the class declares.

### `util.inspect` shows the instance, not the proxy

`util.inspect` renders the class name and the instance's own state:

```text
Account { _balance: 5, _orgId: 'o' }
```

Without this the fallback rendering labels it as a proxy — `Proxy(Account { ... })` — so a reader cannot tell a contracted instance from an accidental one, and a nested instance renders the same way again.

The `_`-prefixed fields **are** shown. That is the point: `inspect` is the surface a developer uses to see what an object actually holds, and hiding the state would defeat it. It is not a serialization format.

The rendering reads own property *descriptors*, so it runs no contract and cannot fail because one does. A contracted instance is therefore inspectable in exactly the situation a reader most needs it: when its invariant is broken, or when a getter throws.

An accessor is not rendered, because it holds no state — its value is already visible through the field it reads. A reference back to an instance already being rendered is shown as `[Circular]`.

The name reported is the class's [`contractName`](#naming-a-class-in-a-failure) when it declares one, and the constructor's name otherwise, so a class that named itself is named the same way in a debugger as in a failure.

`depth` is honoured the way `util.inspect` honours it for a plain object: the instance itself is shown at `depth: 0`, each unit of depth shows one more level, and the first value with no budget left is rendered `[Object]`.

Two options are **not** honoured, because the rendering reports state rather than evaluating it: `showHidden` does not filter the `_`-prefixed fields out (they are the state being shown), and `getters: true` cannot opt an accessor in.

A subclass may replace the rendering by declaring its own method:

```typescript
class Account extends Contracted {
    protected _balance = 0;

    get balance() { return this._balance; }

    [Symbol.for('nodejs.util.inspect.custom')]() {
        return `Account(${this.balance})`;
    }
}
```

### `JSON.stringify` is opt-in

By default `JSON.stringify` emits the instance's own data properties, which are the `_`-prefixed ones:

```typescript
JSON.stringify(Account.new());   // {"_balance":5,"_orgId":"o"}
```

That is a leak, but it cannot be fixed by a default `toJSON`. Which fields are *public* is a decision about your domain, and `_` is a convention this library enforces for assignment rather than a declaration of what may be published. A default would also change the output of every existing `JSON.stringify`, which is the kind of silent break a library must not make.

So a class opts in with `@serializable`, naming the getters to publish:

```typescript
import { Contracted, serializable } from '@final-hill/decorator-contracts';

@serializable('balance', 'orgId')
class Account extends Contracted {
    protected _balance = 0;
    protected _orgId = 'o';

    get balance() { return this._balance; }
    get orgId() { return this._orgId; }
}

JSON.stringify(Account.new());   // {"balance":0,"orgId":"o"}
```

Naming **getters** rather than fields is deliberate: a field name is storage, while a getter is the class's own statement of what is observable, and it is already the only way a caller reads state the encapsulation rule protects. The published shape is therefore the shape a caller can already see. Every name is checked when the decorator runs, so a typo fails at the declaration rather than producing an empty object in whichever logger calls it.

One class declares one shape. Applying `@serializable` twice, or applying it to a class that already declares its own `toJSON`, is a `TypeError` at decoration time — the two declarations cannot both be the shape the class publishes, and silently preferring one of them would publish a shape the author did not choose.

The published shape follows substitution: a subclass that declares its own `@serializable` publishes its own list, and one that declares nothing inherits the base's, because the subclass *is* a base instance. `toJSON` is a public feature, so the entry and exit `@invariant` hold around the whole serialization.

### What is not supported

Neither of these produces a usable copy, and both are limitations rather than defects:

| Expression | Result |
| --- | --- |
| `{ ...instance }` | own data only; methods live on the prototype, so they are lost, and the copy is not contracted |
| `structuredClone(instance)` | `DataCloneError` |

`structuredClone` fails on **any** `Proxy`, not just this library's — a bare `new Proxy({ a: 1 }, {})` fails the same way. A `toJSON` does not help it either, since cloning does not consult that method. A copy that is both useful and contracted needs an explicit copy protocol, which is a larger question than a serialization surface and is not provided here.

## Asynchronous features

A feature declared `async` is fully contracted. Because an `async` body returns its promise before a single line of it has run, the exit boundary follows the value: `@ensures` and the exit `@invariant` are evaluated after the promise settles, against the state the body actually reached.

```typescript
class Account extends Contracted {
    protected _balance = 0;
    public _ledger!: Ledger;                 // a collaborator the caller sets
    get balance() { return this._balance; }

    @demands(({ self, args: [amount] }) => self.balance + amount >= 0)
    @ensures(({ self, args: [amount], old }) => self.balance === old.balance + amount)
    async deposit(amount: number): Promise<void> {
        await this._ledger.record(amount);   // suspension happens here
        this._balance += amount;              // observed by @ensures
    }
}
```

The lifecycle is unchanged in order and in count: `@invariant` -> `@demands` -> body -> `@ensures` -> `@invariant`, with the invariant evaluated twice per call. Only the *position* of the exit checks differs, because the body has not finished until the promise settles. A `@rescue` observes rejections as it observes synchronous throws, and `retry` restarts the lifecycle for an asynchronous feature too.

### Failure is delivered as a rejection

A contract violation on an `async` feature reaches the caller as a rejected promise, never as a synchronous throw — the same way the feature's own errors reach it. Adding a contract to a feature must not change how its failures are observed.

```typescript
await assert.rejects(() => account.deposit(-5));  // AssertionError, not a sync throw
```

This follows from substitutability. `() => T` and `() => Promise<T>` are mutually non-assignable in TypeScript, so neither is a subtype of the other and no sync/async conversion is implied. What must hold is the observable surface: a caller of the undecorated feature receives a promise that may reject, so a caller of the contracted feature must receive the same.

### A synchronous feature must not return a promise

Contracts on a feature that is not declared `async` are evaluated when its body returns. A body that defers its work through a promise would therefore be checked before it has done anything, so this is rejected:

```typescript
@ensures(...)
thenable(): Promise<void> {           // AssertionError: not declared 'async'
    return (async () => { await work(); this._value++; })();
}
```

Declare the feature `async` instead. Awaiting arbitrary thenables was rejected as a rule because it would make the `async` keyword optional while silently changing when failures are reported: a plain function cannot return pending work *and* raise the resulting failure itself.

### An awaited predicate

An `async` feature's exit checks already sit behind its promise, so its entry checks can wait for one too. Declaring `awaitPredicate` allows a `@demands` or `@ensures` predicate to answer with a promise, which the lifecycle awaits before it decides the arm:

```typescript
class Account extends Contracted {
    protected _limit = 100;
    protected _balance = 0;

    @demands(async ({ self, args: [amount] }) => self._balance + amount <= self._limit, { awaitPredicate: true })
    @ensures(async ({ self, args: [amount], old }) => self._balance === old._balance + amount, { awaitPredicate: true })
    async deposit(amount: number): Promise<void> {
        this._balance += amount;
    }
}
```

The option is the opt-in, not the predicate's shape. Without it an `async` predicate is a compile error and, at runtime, the same refusal a synchronous feature gives: a verdict that has not settled must not be read as a yes.

Awaiting a predicate decides only *when* the verdict arrives, not what it means:

- Only a resolved `true` permits the call. A resolved non-boolean is refused, exactly as a synchronous non-boolean is.
- A predicate that throws or rejects is a **failed arm**, not an abort. Within one class it fails that class's conjunction; across classes a sibling class's conjunction may still permit the call, and the rejection is raised only if every class conjunction fails. `@ensures` is AND-composed, so every arm is still evaluated and the rejection is reported with the others.

The option is refused where nothing could await it: a getter or setter (read or assigned synchronously), a sync generator (whose `next()` returns `{ value, done }` with nothing to await), `@invariant` (evaluated on every accessor access), and a schema arm (`validate` is synchronous). Each refusal happens where the declaration is written, naming the reason.

The exit checks keep their place. When no arm asked to be awaited, `@ensures` and the exit `@invariant` run in the tick the body settles in, so a caller that resumes cannot observe state the invariant has not approved. Only a declaring arm adds a suspension, and the exit `@invariant` runs as soon as that suspension settles.

An awaited `@demands` keeps the instance reachable across one more await boundary, so a concurrent caller can observe it between the check and the body. That window is the same one a hand-written guard that reads a database already has; it is not hidden here.

#### An async generator

An async generator's `next()` returns a promise, so the same option is available on its arms. A postcondition is awaited in the step that delivers the value, and a precondition is awaited in the first step, because the call returns the generator object and cannot also be a promise for a verdict:

```typescript
class Stream extends Contracted {
    protected _participant = false;

    @demands(async ({ self }) => self._participant, { awaitPredicate: true })
    @ensures(async () => true, { awaitPredicate: true })
    async *payments(): AsyncGenerator<number> {
        yield 1;
    }
}
```

The call returns the async iterator, so `for await` works unchanged, and a rejected precondition reaches the caller as a rejected `next()` rather than as a throw at the call. It stays outside a `@rescue` scope, exactly as a rejected precondition on an `async` method does, because there is no body for a retry to resume.

A sync generator refuses the option: its `next()` returns `{ value, done }`, so awaiting a verdict there would change the protocol rather than only the timing. On a generator kind the option is also refused alongside `normalize`, because the generator object is created from the arguments the call received and an awaited verdict would settle after the body had been given its inputs.

### Generators

A generator has a contract boundary per **step**, not one per call. Calling the feature runs nothing; each `next()` runs the body from where it was suspended up to the following `yield`. When `next()` returns the segment has finished and the instance holds the state it will be observed with, so the contracts bracket each step:

```text
call    -> @invariant, @demands      the call arguments are P
next()  -> @invariant                entry of the step
segment -> body up to the next yield
next()  -> @ensures, @invariant      the yielded value and the new state are Q
```

An async generator whose arms declare `awaitPredicate` moves the two verdicts to the step boundaries, which are already promises:

```text
call    -> @invariant                   P is decided by the first step
next()  -> await @demands, @invariant   the call arguments are P
segment -> body up to the next yield
next()  -> await @ensures, @invariant   the yielded value and the new state are Q
```

The call returns the generator object either way, so `for await` is unaffected; only the step that would start the body waits for the verdict. A precondition that rejects leaves the traversal unstarted, so every later step meets it again rather than advancing the iterator the call created.

This is the same sandwich shown above, applied once per step. A yield is the observable delivery of a traversal, which is what `@ensures` describes, so every yielded value must satisfy it:

```typescript
class Counter extends Contracted {
    protected _count = 0;

    @ensures(({ self, args: [_value], old }: EnsuresSubject<Counter, [number], unknown>) => self._count === old._count + 1)
    *tick(): Generator<number> {
        this._count++; yield this._count;   // each step is checked
        this._count++; yield this._count;
    }
}
```

The `old` snapshot is per step, not per traversal: it describes the state the segment is about to change. A `return` value is not covered by `@ensures`, because nothing is yielded.

#### Why the invariant runs on every resume

A suspended generator's instance is publicly reachable, so another feature can be called on it between yields. Checking the invariant only at completion would leave the object knowingly invalid for the whole traversal, and would never check at all if the iterator were abandoned or only partially drained. Evaluating it on each resume is what keeps the guarantee every other feature already has: no public interaction leaves the object invalid.

```typescript
const iterator = ledger.payments();
iterator.next();         // segment 1 checked on exit
ledger.audit();          // a public call, and it sees a valid object
```

#### `@demands` describes the call

`@demands` runs once, on the first step: there is one call, so there is one precondition. A later step may also be *given* a value through `next(value)`, which becomes the value of the preceding `yield` expression and is not an argument of the call; that input is checked as a precondition **when it is present**. `for...of` iterates with `next()` and injects nothing, so it never re-enters the precondition with `undefined`:

```typescript
@demands(({ args: [count] }) => count > 0)
*gen(count: number): Generator<number> { /* ... */ }

for (const value of obj.gen(3)) { /* works: no value is injected */ }
```

#### `@rescue` covers the traversal

A generator that has already been consumed cannot be resumed from the beginning, so `retry` restarts the traversal, rerunning the body exactly as it does for an ordinary feature. A throw escaping a step is what the handler observes.

## Note on Private Fields and Accessors

Due to the use of JavaScript `Proxy` in the implementation of this library, native `#private` fields and the `accessor` keyword are **not supported**. Instead, use conventional private fields (e.g., `_private`) and define explicit getter/setter pairs for encapsulation:

```typescript
class Example extends Contracted {
    private _value = 0;
    get value() { return this._value; }
    set value(v: number) { this._value = v; }
}
```

Do **not** use:

- `#privateField` syntax
- `accessor foo` syntax

These will not work correctly with the contract enforcement provided by this library.

## Invariants

Use the `@invariant` decorator on your class to enforce relationships between properties and methods. The invariant is checked after construction, before and after every method execution, and before and after every get/set usage.

```typescript
@invariant(({ self }) => self.value >= 0)
class Foo extends Contracted {
    protected _value = 0;
    get value() { return this._value; }
    set value(v: number) { this._value = v; }

    inc(): void { this.value++; }
    dec(): void { this.value--; }
}
```

### Contract predicates must return a boolean

`@invariant`, `@demands`, and `@ensures` predicates must return `true` or `false`. The result is not coerced: a non-boolean result raises an `AssertionError` naming the contract, the feature, and which predicate in the composition failed.

```typescript
@demands(() => Promise.resolve(true))  // AssertionError: returned a Promise
```

This is deliberate. A `Promise` is always truthy, so coercing the result would silently treat an accidentally asynchronous predicate — one that has not actually checked anything yet — as a satisfied contract. Failing closed is the only safe option, and the message points at the mistake.

A predicate that needs an asynchronous answer is supported on an `async` feature, when the declaration opts in: see [An awaited predicate](#an-awaited-predicate).

Asynchronous *features* are supported; see [Asynchronous features](#asynchronous-features).

### Contract predicates may not change the instance

A predicate answers a question, so it cannot change the state it is asked about. `@invariant`, `@demands`, and `@ensures` receive a **read-only view** of the instance: assigning, deleting, or defining a property raises a `TypeError` naming the property.

```typescript
@demands(({ self }) => { self._value = 0; return true; })
// TypeError: A contract predicate may not assign '_value'.
```

This matters because a predicate runs *between* the entry and exit `@invariant`. A write inside a predicate can therefore hide a violation the invariant would otherwise have reported, turning a detectable bug into a silent one.

```typescript
@invariant(({ self }) => {
    self._value = 0;          // would repair the state being checked
    return self._value >= 0;  // and then pass
})
```

`@rescue` is deliberately **not** restricted. Restoring corrupted state is its purpose, so its handler receives the raw instance.

#### What is not blocked

The guard covers the instance's own surface. A mutation *through* a nested value still reaches the shared object:

```typescript
@demands(({ self }) => { self._items.push(item); return true; })  // not intercepted
```

Closing that would mean deep-wrapping every value a predicate reads, which changes object identity and would break legitimate comparisons such as `old.child === self.child`. The guarantee is therefore "a predicate cannot assign to the instance", which is the case that corrupts contract evaluation.

The feature body is unaffected: it still receives the instance itself and mutates freely. The view is scoped to the predicate call, which is why a scoped `Proxy` is used rather than `Object.freeze` — freezing is permanent, and would leave the body unable to change anything afterwards.

### Subcontracting and Invariants

When subclassing, if a subclass defines its own `@invariant`, the resulting invariant is **strengthened**: the subclass invariant and the base class invariant are both enforced (they are logically AND-ed together). This means all invariants in the inheritance chain must hold for the object to be valid.

```typescript
@invariant(({ self }) => self.value >= 0)
class Base extends Contracted {
    // ...
}

@invariant(({ self }) => self.value <= 10)
class Sub extends Base {
    // ...
}
// The effective invariant for Sub is: (self.value >= 0) && (self.value <= 10)
```

## Demands

Use the `@demands` decorator to specify preconditions for methods or get/set. If the condition fails, an error is thrown before the method executes.

```typescript
class Foo extends Contracted {
    protected _value = 0;
    get value() { return this._value; }
    set value(v: number) { this._value = v; }

    @demands(({ self }) => self.value >= 0)
    dec(): void { this.value--; }
}
```

### Subcontracting and Demands

`@demands` composes in two directions at once, and they are different operations:

- **Within one class, the arms are ANDed.** Several `@demands` on one method are clauses of a single `require` assertion, and every clause must hold.
- **Across classes, the classes are ORed.** Each class contributes one conjunction, and satisfying any class's conjunction admits the call.

So the requirement for a feature is `(a1 ∧ a2) ∨ (b1 ∧ b2) …` — a disjunction of conjunctions. This is the rule Design by Contract states: *"An assertion is expressed as one or more assertion clauses which are logically `and`-ed together"*, and only a redefinition's `require else` is *"logically `or`-ed with the original precondition"*.

Inheriting and overriding weakens the precondition, because the subclass and base class conjunctions are OR-ed:

```typescript
class Base extends Contracted {
    @demands(({ args: [x] }) => x >= 0)
    foo(x: number) { /* ... */ }
}

class Sub extends Base {
    @demands(({ args: [x] }) => x === 42)
    override foo(x: number) { /* ... */ }
}
// The effective demand for Sub#foo is: (x >= 0) || (x === 42)
```

Stacking two arms on one method, in the same class, is a **conjunction**:

```typescript
class Foo extends Contracted {
    @demands(({ args: [x] }) => x % 2 === 0)
    @demands(({ args: [x] }) => x >= 100)
    bar(x: number): number { return x; }
}
// The effective demand for Foo#bar is: (x % 2 === 0) && (x >= 100)
```

A second `@demands` in the same class is therefore a **narrowing**: `bar(100)`
and `bar(102)` are admitted, and `bar(2)` is refused even though the even-arm
holds. This matches how the decorators read — "both must hold" — and it matches
`@ensures` and `@invariant`, which AND their same-class arms for the same reason.

A subclass that declares *several* arms therefore contributes one conjunction made
of them all, OR-ed against the inherited conjunction:

```typescript
class Base extends Contracted {
    @demands(({ args: [x] }) => x >= 1000)
    m(x: number) { /* ... */ }
}

class Sub extends Base {
    @demands(({ args: [x] }) => x > 0)
    @demands(({ args: [x] }) => x < 10)
    override m(x: number) { /* ... */ }
}
// The effective demand for Sub#m is: (x >= 1000) || ((x > 0) && (x < 10))
// m(1000) and m(5) are admitted; m(50) is not.
```

The weakening diagnostic described under [Composition follows variance](#composition-follows-variance) compares a class against the ones it **inherited**. An arm stacked in the same class is ANDed, so it takes effect and is not reported; only a subclass class—a new alternative in the OR—is diagnosed.

A demand is called with a `DemandsSubject`: `{ self, args }`. `args` is the
**argument list** of the invocation, so destructure it inside the parameter:
`({ args: [x] }) => x >= 0`. Writing `({ args }) => args >= 0` does not compile,
because `args` is the array rather than the first argument.

A predicate takes one object rather than a positional list, so the shape it
expects is visible where it is declared: a predicate that reads only `self` is
written `({ self }) => ...`, and the parameter list says so. The runtime supplies
every field listed above whether or not the predicate destructures it.

## Ensures

Use the `@ensures` decorator to specify postconditions for methods or get/set. If the condition fails, an error is thrown after the method executes.

```typescript
class Foo extends Contracted {
    protected _value = 0;
    get value() { return this._value; }
    set value(v: number) { this._value = v; }

    @ensures(({ self }) => self.value >= 0)
    dec(): void { this.value--; }
}
```

### The `old` instance

A postcondition receives `old`, a snapshot of the instance taken immediately before the feature ran. `old` inherits from the instance, so prototype getters and methods remain usable, and reading a prototype getter on `old` returns the historical value:

```typescript
class Counter extends Contracted {
    protected _n = 0;
    get n() { return this._n; }

    @ensures(({ self, old }) => self.n === old.n + 1)
    inc(): void { this._n++; }
}
```

Own state is copied, so mutations made by the feature body are not visible through `old`. The copy is deep for the containers contracts routinely compare:

| Value | Behaviour in `old` |
| --- | --- |
| Primitives | copied |
| Arrays | cloned recursively |
| `Date` | cloned |
| `Map`, `Set` | cloned (keys and values recursively) |
| Plain objects | cloned recursively, including cycles |
| Class instances | **shared by reference** |
| Functions | **shared by reference** |

Class instances and functions are shared deliberately. They carry behaviour, so a structural copy would produce an object that is not a real instance of its class, and many cannot be cloned meaningfully at all. The consequence is that mutating a class instance held in a field *is* visible through `old`; if a postcondition depends on such an object's previous state, copy it explicitly in the predicate.

Accessors are copied as descriptors rather than evaluated, so snapshotting never invokes a getter.

### The `oldArgs` arguments

`oldArgs` is the same snapshot, taken over the call's arguments instead of the
instance. It is what lets a postcondition describe an object it was *given*: a
consequence that spans two objects belongs to neither one, so it is stated by a class
that takes both as arguments, and `oldArgs` is how that class asks what its argument
was before the call.

```typescript
class Usage extends Contracted {
    @demands(({ args: [book] }) => !book.onHold)
    @ensures(({ args: [book], oldArgs: [before] }) => book.onHold && !before.onHold)
    holdForPatron(book: Book, _patron: string): void { book.placeHold(_patron); }
}
```

Without `oldArgs` the only spelling of that property is `book.onHold && !book.onHold`,
which is false for every book, or a comparison against the argument itself, which is
vacuously true: `old` shares a class instance by reference, so `old.…` and `self.…` are
the same object when the instance is held in a field.

It follows `old`'s policy exactly, and one detail is worth stating because it differs
from the instance case: a **contracted argument** is copied the way `old` is. The copy
is a new object that shares the argument's prototype and its own state, so a getter on
it reads the historical value. Its descriptors are read below the proxy, so
snapshotting an argument does not run that object's contracts and does not fail on an
instance that is already invalid. Every other argument takes the field rule: plain
containers are cloned, class instances are shared by reference.

The snapshot is taken **after `@demands` and before the body**, so it is the argument
the body actually receives — a normalizing precondition has already replaced it — and
a mutation the body makes is not visible through it. A `@rescue` that retries takes a
fresh snapshot for the retried attempt.

It is taken whenever the feature declares a predicate `@ensures` arm, whether or
not that particular arm reads it, because an arm is not inspectable for what it
references. One case is excluded on the strength of the declaration rather than a
guess: when **every** `@ensures` arm is a Standard Schema, no arm is handed the
subject at all — a schema validates the result — so neither snapshot is taken.

Two consequences follow when an arm could read it:

- An argument that cannot be described fails the call. A `Proxy` with a throwing
  `getPrototypeOf`, for instance, raises a `TypeError` naming the feature and the
  argument's position before the body runs.
- A large plain-data argument is deep-cloned on every call. A 200 000-element array
  measured 1.4 ms per call, against about 1 µs for the same feature with no `@ensures`.

A getter and a generator carry an empty `oldArgs`: their `args` describes a result or
a yielded value, neither of which has a pre-state.

### Subcontracting and Ensures

When subclassing, if a subclass defines its own `@ensures` for a method, the resulting postcondition is **strengthened**: the subclass and base class ensures are AND-ed together. The method's result must satisfy **all** ensures in the inheritance chain.

```typescript
class Base extends Contracted {
    @ensures(({ args: [x] }) => x >= 0)
    foo(x: number) { /* ... */ }
}

class Sub extends Base {
    @ensures(({ args: [x] }) => x <= 10)
    override foo(x: number) { /* ... */ }
}
// The effective ensures for Sub#foo is: (x >= 0) && (x <= 10)
```

A postcondition is called with an `EnsuresSubject`: `{ self, args, old, result }`.
`args` is the argument list, `old` is the snapshot of the instance from before the
feature ran, and `result` is the value the feature produced. Destructure the
fields the predicate reads; the runtime supplies the rest unused.

### The `result`

A postcondition receives `result`, the value the feature returned:

```typescript
class Proposal extends Contracted {
    protected _state = 'Draft';
    get state() { return this._state; }

    @ensures(({ result }: EnsuresSubject<Contracted, any[], any>) => result.state === 'Proposed')
    submit(): Proposal {
        this._state = 'Proposed';
        return this;
    }
}
```

For a getter, `result` is the value the getter returned. For an `async` feature
it is the settled value, so the postcondition observes the promise's resolution
rather than the promise. For a generator it is the value yielded by the step being
checked, because a generator's boundary is per step.

A rejected `async` feature has no value to describe, so `@ensures` does not run for
it; the rejection reaches the caller (or `@rescue`) directly. The same holds for a
getter that returns a promise, which is refused as an `async` mistake before any
postcondition is evaluated: `result` is therefore the value a *synchronous* getter
returned.

Every arm receives the **same** result: the raw value the body produced. A
normalizing schema arm validates that value and only then replaces what the caller
receives, so a predicate and a normalizing schema in one composition agree about
what they were shown. `result` is therefore *not* the post-normalization value.

A write has no value to deliver, so for a setter `result` is the value that was
assigned.

## Rescue

Use the `@rescue` decorator to handle exceptions thrown by a method, restore invariants, or retry execution:

```typescript
import { Contracted, rescue } from '@final-hill/decorator-contracts';

class Example extends Contracted {
    private _value = 3;
    get value() { return this._value; }
    set value(v) { this._value = v; }

    @rescue(({ self }) => self.value = 5)
    method1(): void { throw new Error('I am error'); }
}
```

You can also use the `retry` function in your rescue handler to attempt the method again:

```typescript
class Example extends Contracted {
    @rescue(({ retry }) => retry(3))
    method(value: number): number {
        if (value <= 0)
            throw new Error('value must be greater than 0');
        else
            return value;
    }
}
```

`retry` passes **only** the arguments you give it — it does not replay the original arguments. To retry with the same arguments, forward the `args` you received:

```typescript
@rescue(({ args, retry }) => retry(...args))
```

Calling `retry()` retries with no arguments.

A `@rescue` handler **cannot supply the feature's result**. Only `retry` can produce one, by running the body again; a value returned from the handler is ignored, and the original error is raised to the caller when `retry` is not called. To recover with a substitute value, restructure the body to accept the alternative and retry with it:

```typescript
@rescue(({ args, retry }) => {
    // the handler restores state, then asks for a second attempt
    retry(...args);
})
method(value: number): number { /* ... */ }
```

This keeps the postcondition meaningful: a result the body never produced would not be covered by `@ensures`.

### What a `@rescue` observes

A handler is the place to repair an instance, so it sees every failure that leaves state worth repairing:

| Failure | Reaches the feature's own `@rescue`? |
| --- | --- |
| the body throws | **yes** |
| own `@ensures` fails | **yes** |
| own `@invariant` fails, on entry or exit | **yes** |
| own `@demands` fails | **no** |

The last row is deliberate. A precondition rejects a call that has not begun, so there is no body to resume, and a handler that retried with an argument the precondition also rejects would recurse without end. A failed precondition therefore reaches the caller directly.

The third row is what makes a broken instance recoverable. Once an instance fails its invariant, every accessor throws on exit, so without this a handler could not even reach the state it would fix:

```typescript
import nodeAssert from 'node:assert/strict';
import { Contracted, invariant, rescue } from '@final-hill/decorator-contracts';

@invariant(({ self }) => self._balance >= 0)
class Account extends Contracted {
    public _balance = 1;
    @rescue(({ self }) => { self._balance = 0; })
    withdraw(amount: number): void { this._balance -= amount; }
}

const account = Account.new();
nodeAssert.throws(() => account.withdraw(5), /@invariant failed/); // overdrawn
account._balance;                                                  // 0 — usable again
```

The call still fails, because `@rescue` resumes a body and this one has already run. What the handler buys is an instance that is valid again, which a later `retry` can use.

A getter or setter behaves the same way: the handler runs and can repair the instance, but the access is not resumed, because an accessor has no body to re-run. A handler that repairs a getter's state therefore leaves the instance usable without that particular read succeeding.

A handler is called **before** the invariant is re-tested, so it can repair the state rather than being denied the attempt. That means a handler observes the error that failed, which is the body's own error when the body threw.

When nothing has repaired the instance, the invariant failure supersedes the original on the way to the caller, and the original travels as `cause`:

```typescript
import { Contracted, invariant } from '@final-hill/decorator-contracts';

@invariant(({ self }) => self._balance >= 0)
class Account extends Contracted {
    public _balance = 1;

    withdraw(amount: number): void {
        this._balance -= amount;
        if (this._balance < 0) throw new Error('insufficient funds');
    }
}

try {
    Account.new().withdraw(5);   // body throws, and leaves the balance negative
} catch (error: any) {
    error.violation.contract;    // '@invariant'
    error.cause.message;         // 'insufficient funds'
}
```

A handler that repairs the state before declining to retry prevents that: the instance is valid by the time the invariant is re-tested, so the body's own error is what the caller receives.

Because a handler runs before the invariant is re-tested, it receives the error that failed rather than the invariant failure that may supersede it. A per-feature handler knows which feature it was attached to, so that is unambiguous; a class-level handler covers every feature, which is why the subject carries `feature` (see [One handler for a whole class](#one-handler-for-a-whole-class)).

### Retry bounds

`retry` restarts the body, so it can always be attempted again. The one boundary that cannot be restarted is the *entry* check: nothing has run yet, so a retry can only re-check the state the handler just set. That repair is attempted **once**; if the invariant still fails, the failure is raised rather than looping, because every further attempt would fail identically.

Everywhere else, retries are unbounded by default and `maxRetries` bounds them, as described under [N-Version programming](#robustness-organized-panic-and-the-benefits-of-rescue). An unbounded handler that never repairs will therefore loop until it does — that is the price of allowing a handler to choose the next alternative.

### One handler for a whole class

`@rescue` also applies to a class, where it covers every feature that declares none of its own:

```typescript
import { Contracted, rescue } from '@final-hill/decorator-contracts';

@rescue(({ feature, error }) => {
    // one translation and one telemetry event, whichever verb failed
    console.log(`${String(feature)} failed`, error);
})
class Service extends Contracted {
    charge(_amount: number): void { /* ... */ }
    refund(_amount: number): void { /* ... */ }
}
```

The subject is unchanged, and `feature` is what makes the form usable: a per-feature handler knows its own name because it was written next to it, while a class-level handler serves all of them. It holds the property key the lifecycle was running for, so `delete` reports the deleted property and an accessor reports its own name.

**Precedence** is fixed, and the two rules answer different questions:

1. A **feature-level** declaration wins over any class-level one, including one on the class that declares the feature. Inheriting a feature declaration from a base class already works, and being inherited is not a reason to lose to the class-level form.
2. Otherwise the **nearest class-level** declaration walking up the constructor chain applies, so a subclass overrides a handler its base declared without restating it per feature.

```typescript
class Base extends Contracted {
    @rescue(({ self }) => { self._reset(); })     // 1: wins for `run`
    run(): void { throw new Error('boom'); }

    _reset(): void { /* ... */ }
}

@rescue(({ error }) => { console.log(error); })   // 2: wins for `other`
class Sub extends Base {
    other(): void { throw new Error('boom'); }
}
```

**What it covers** is every feature the lifecycle runs for: methods, getters, setters, async functions, generators, and the `delete` trap. A getter has no body to re-run, so `retry` on a failing read restarts the read rather than supplying a value, which is what a per-feature handler does already.

A `_`-prefixed feature is covered by neither form. The decorator refuses a feature-level `@rescue` on one, so the class-level form leaves it out too: a feature a consumer cannot override is a feature they could not exempt from the class handler.

**What it does not solve.** A class-level handler inherits the per-feature semantics exactly, so it does not make a typed precondition reachable: a failed `@demands` still never consults a handler, because nothing ran. Rescue means "resume the body", and a failed precondition has no body to resume; use the [`onViolation` factory](#raising-a-typed-error-with-onviolation) for that.

`maxRetries` is counted per invocation of the feature the handler served, not across the class, so two failing calls each get their own budget, and one failing feature does not spend another's.

### Robustness, Organized Panic, and the Benefits of `@rescue`

The `@rescue` decorator enables a mechanism for **Robustness** in your code. It allows your implementation to respond to situations not specified, providing the ability to handle exceptions in a structured way. This is sometimes called **Organized Panic**.

In addition, `@rescue` provides a foundation for **N-Version programming**, **Fault-Tolerance**, and **Redundancy**. You can implement multiple strategies for handling errors, retrying with alternative logic or data, and ensuring your application can recover from unexpected failures.

A retried invocation re-enters the full assertion lifecycle (`@invariant` -> `@demands` -> body -> `@ensures`), and if it fails again the `@rescue` handler runs again. This means the handler is executed once per attempt, which is what N-Version programming requires: each invocation of the handler can select the next alternative.

A dated example of this is performing ajax requests in a multi-browser environment:

```typescript
import { Contracted, rescue } from '@final-hill/decorator-contracts';

declare function legacyGet(url: string): string;
declare function activeXGet(url: string): string;
declare function xhrGet(url: string): string;
declare const window: any;

class AjaxRequest extends Contracted {
    private _version = 0;
    private _versions = ['legacy', 'activex', 'xhr'] as const;

    @rescue(({ self, args, retry }) => {
        self._version++;
        retry(...args);
    }, { maxRetries: 2 })
    get(url: string): string {
        const version = this._versions[this._version];

        switch (version) {
            case 'legacy':
                if (!window.XMLHttpRequest) throw new Error(`${version} unsupported`);
                return legacyGet(url);
            case 'activex':
                if (!window.ActiveXObject) throw new Error(`${version} unsupported`);
                return activeXGet(url);
            default:
                return xhrGet(url);
        }
    }
}
```

Because a rescue handler may retry unconditionally, retries are unbounded by default. Set the `maxRetries` option on the `@rescue` declaration to bound them; when the limit is reached the last error is raised to the caller:

```typescript
@rescue(({ args, retry }) => retry(...args), { maxRetries: 3 })
```

The option belongs to the declaration because the number of alternatives is a property of the feature, not of an individual failure. It is enforced per invocation of the feature, so a single call performs at most `maxRetries` retries however many `@rescue` executions that involves.

Unlike traditional `try/catch`, where exceptions are non-resumable and often handled far from the source (leading to scattered and redundant error handling), `@rescue` allows for **resumable exceptions** and localized, declarative error handling. This means:

- You can lexically determine where exception handling occurs.
- You can restore invariants or perform corrective actions before retrying or failing.
- You can optionally call `retry` to attempt the method again with new arguments or after fixing state, providing a form of fault tolerance and robustness.
- You can implement alternative strategies for error recovery, supporting N-Version programming and redundancy.

**Inheritance:**

If a base class declares a `@rescue` handler for a method, that handler is inherited by subclasses unless the subclass overrides it with its own `@rescue` declaration. A class-level declaration follows the same rule and is inherited by a subclass that declares none of its own; see [One handler for a whole class](#one-handler-for-a-whole-class) for how the two forms rank against each other.

This approach leads to more maintainable and robust code, as error handling is organized and closely tied to the contract of the class feature, rather than being scattered throughout the call stack.

## Standard Schema

`@invariant`, `@demands`, and `@ensures` accept a [Standard Schema V1](https://github.com/standard-schema/standard-schema) value anywhere they accept a predicate. Zod, Valibot, ArkType, and Effect Schema are then interchangeable: the library consumes the protocol and never depends on a provider.

```typescript
import { z } from 'zod';
import { Contracted, demands, ensures } from '@final-hill/decorator-contracts';

const positive = z.number().positive();
const quantity = z.tuple([z.number().positive()]);

class Inventory extends Contracted {
    protected _stock = 0;
    get stock() { return this._stock; }

    @demands(quantity)                       // validates the argument tuple
    @ensures(positive)                       // validates the result
    add(...[count]: [number]): number {
        this._stock += count;

        return this._stock;
    }
}
```

### What a schema validates

The subject is the subject the contract already describes, so the two kinds of arm are interchangeable:

| Decorator | A schema validates | A predicate receives | Composition |
| --- | --- | --- | --- |
| `@invariant` | the instance | `({ self })` | AND |
| `@demands` | the **argument tuple** | `({ self, args })` | OR |
| `@ensures` | the **result** | `({ self, args, old, oldArgs, result })` | AND |

Because `@demands` validates the argument tuple rather than the first argument, a one-parameter method is written as a tuple of one (`z.tuple([...])`). This keeps the subject unambiguous for any arity, and it is what makes an issue's `path` point at the argument that failed.

A schema is the subject for the contract, not for the feature it happens to guard: `@demands` takes the tuple, `@ensures` takes the result, `@invariant` takes the instance. Declaring the tuple once and sharing it keeps that true across every feature with the same shape:

```typescript
const quantity = z.tuple([z.number().positive()]);

class Inventory extends Contracted {
    @demands(quantity) add(count: number): number { /* ... */ }
    @demands(quantity) remove(count: number): number { /* ... */ }
}
```

### `normalize` and `@invariant`

`normalize` replaces the contract's subject with the schema's output, which is meaningful where the subject is something the runtime can substitute: the arguments for `@demands`, and the result for `@ensures`.

An invariant's subject is the instance, and nothing replaces it. `normalize` is therefore **refused at decoration time**, for either kind of arm:

```text
@invariant cannot normalize: its subject is the instance, which no arm can replace.
```

The option is refused for what it would do rather than for appearing, so
`normalize: false` is still accepted.

### Composition follows variance

The rules above are the substitution rules, not a convention:

- **`@demands` is contravariant across classes.** A subtype may accept *wider* input than its supertype, so each class's conjunction is OR-ed with the others and any inherited conjunction satisfies the call. A subtype adding a class therefore **weakens** the precondition. Within one class the arms are AND-ed, because they are clauses of one assertion rather than alternatives.
- **`@ensures` and `@invariant` are covariant.** A subtype may promise *narrower* output and must preserve *more* state, so conditions are AND-composed throughout — across classes as well as within one. A subtype adding an arm therefore **strengthens** the obligation.

A schema arm composes exactly like a predicate arm, because the rule belongs to the contract rather than to the kind of arm. Within one class a schema and a predicate are clauses of one conjunction; two `@demands` on one method are AND-ed just as two `@ensures` or two `@invariant` arms are. Across classes, `@demands` conjunctions are OR-ed while `@ensures` and `@invariant` arms are AND-ed.

**A narrowing subclass precondition has no effect, and that is correct.** Writing `@demands(z.number().min(5))` as the *only* arm of a subtype does not restrict anything, because the subclass conjunction is OR-ed with the inherited one. A subtype is not permitted to narrow what its supertype accepts, so the runtime refuses to give it that power. TypeScript will not catch the mistake either — **method parameters are bivariant** under `strictFunctionTypes` — so this is a review obligation. Declare input schemas on the base feature, or add the clause *alongside* the inherited ones in the base class.

Because that mistake is easy to make and silent, declaring a `@demands` arm on a feature that already has inherited arms **warns** at decoration time, naming the feature and the inherited arm count:

```text
@demands on add adds a class whose precondition is OR-ed with 2 inherited arm(s).
`@demands` arms are ANDed within a class but ORed across classes, so this class
cannot narrow what an inherited class admits: satisfying any inherited conjunction
still allows the call. Put the restriction in the base feature, or declare the arm
with `allowWeakening` if a genuine weakening is what was meant.
```

It warns rather than throws because the arm is always a legal weakening — the defect is the author's model of it, not the declaration. Pass `{ allowWeakening: true }` when the wider precondition is what you meant.

The warning is issued once per feature however many arms the class declares, since it describes the feature rather than any one arm. An arm stacked in the **same** class is not diagnosed at all: it is ANDed, so it narrows as written.

`allowWeakening` is refused on `@ensures` and `@invariant`. It suppresses a diagnostic about the cross-class OR of preconditions, which only `@demands` has, so on an AND-composed contract it would be a declaration that could never do anything. This is the same rule `normalize` and `onViolation` follow: an option that cannot act is a mistake about which contract the declaration belongs to.

**This asymmetry is `@demands`-only.** An `@ensures` arm on a subclass is AND-composed, so it genuinely strengthens the obligation and takes effect:

```typescript
class Base extends Contracted {
    @ensures(({ result }: { result: number }) => result >= 0)
    m(): number { return 5; }
}

class Sub extends Base {
    @ensures(({ result }: { result: number }) => result <= 3)   // does restrict the result
    override m(): number { return 5; }
}

Base.new().m();   // 5
Sub.new().m();    // @ensures failed: the base arm passes, the subclass arm does not
```

`@invariant` behaves like `@ensures`: it is AND-composed and covariant. Only a precondition is contravariant across classes, which is why only a precondition has an arm that cannot narrow *across the class boundary*. A `@demands` arm stacked in the same class is ANDed and does narrow; a `@demands` arm added in a subclass is OR-ed with the inherited conjunction and cannot.

### Failure reporting

A schema failure carries the provider's own `issues` in the structured payload, and renders them into the message:

```typescript
try {
    inventory.add(-1);
} catch (error) {
    error.violation?.contract;   // '@demands'
    error.violation?.issues;     // ReadonlyArray<{ message, path? }>
}
```

One consequence of validating the argument tuple is that an issue's `path` is also relative to it, so the first argument is index `0`:

```text
@demands failed for Shipping.send (1 of 1 schema unsatisfied: schema #1: ...).
Reported: 0.zip: Invalid string: must match pattern /^\d{5}$/.
```

### Normalization is opt-in

`validate` may transform its input. Applying that transformation changes what the body receives and what later contracts observe, so it is an explicit choice:

```typescript
@demands(trimmedName, { normalize: true })
rename(name: string): void { /* receives the trimmed name */ }
```

- **`@demands`** composes in two steps: within one class the arms are ANDed into one conjunction, so a normalizing arm governs the arguments that class admits; across classes the conjunctions are ORed, and the first class conjunction that admits the call decides the normalized value. At most one arm per class may normalize, so a conjunction has a single value to agree on — declared twice in one class, the arms are refused rather than resolved arbitrarily.
- **`@ensures`** is AND-composed throughout, so two normalizing arms would disagree about what the caller receives. That is refused at decoration time rather than resolved arbitrarily.

Off by default: without `normalize`, a schema only reports a verdict.

### Synchronous only

Contract evaluation is synchronous, so a `validate` that returns a Promise is refused with a message asking for a synchronous schema. Treating a pending validation as satisfied would be worse than failing, and awaiting would move the feature's boundary.

### No type inference

Decorators cannot change a feature's signature, so a schema gives **runtime enforcement only**: it neither narrows the declared parameter types nor infers `Input`/`Output`. Accurate inference needs a builder API, which this library does not have.

### Providers

Any implementation of the protocol works, and no provider is a dependency. The `StandardSchemaV1` types are exported if you want to annotate your own schemas:

```typescript
import type { StandardSchemaV1 } from '@final-hill/decorator-contracts';
```

## Inspecting contracts

`getContractMetadata(Class)` reports the contracts a class declares, and
`getFeatureContracts(Class, feature)` reports the arms that apply to one feature
in the order they are evaluated. Use them instead of reading `Contracted[Symbol.metadata]`
directly: the symbol holds the record the runtime consults, so a consumer who edits
it edits their own class's contracts. The accessors return frozen copies.

This is what turns "every public verb declares a precondition" into one
architectural test rather than one test per verb:

```typescript
import {
    Contracted, getContractMetadata, getFeatureContracts, demands,
} from '@final-hill/decorator-contracts';

class Repository extends Contracted {
    public _connected = true;
    get connected() { return this._connected; }

    @demands(({ self }) => self.connected)
    read(_id: string): unknown { return { id: _id }; }
}

const metadata = getContractMetadata(Repository);

metadata.invariants;                  // every class-level arm
metadata.demands['read'].length;     // 1: the conjunctions declared for `read`, one per class
metadata.demands['read'][0].arms;    // the arms in that class's conjunction
getFeatureContracts(Repository, 'read').demands.length;  // 1
```

The lists are already **effective**: a subclass's record contains its own
declarations and the inherited ones, so there is no prototype chain to walk. The
order is the evaluation order — inherited classes first, then the class's own, and
within one class in **reverse source order**, because decorators evaluate
bottom-up.

A precondition is stored as the composition the runtime evaluates — a disjunction of
conjunctions — so `demands` is a list of **groups**, one per class that declared an
arm. Every arm in a group must hold, and the call is admitted when any group does:

```typescript
const { demands: groups } = getFeatureContracts(Sub, 'withdraw');

groups.map(group => group.arms.length);  // e.g. [2, 1]: the base requires both, the subclass one
groups[0].arms[0].arm;                   // the first arm the consumer declared for the base
```

A class that declares nothing has no record at all, so both accessors report empty
lists rather than `undefined`.

`@rescue` is reported as the declaration the runtime would apply. A feature’s own
handler is `metadata.rescue[feature]`; when it declares none, `metadata.classRescue`
is the handler a [class-level declaration](#one-handler-for-a-whole-class) gives it,
and `getFeatureContracts` returns that one. A `_`-prefixed feature has neither, so
both report `undefined` for it.

### A predicate arm and a schema arm are not equally readable

The arm you get back is the one you declared, so a test can compare it against the
declaration by identity. What it can then *do* with it depends on the kind:

- A **predicate** is opaque. Calling it is the whole interface: `({ args }) => args[0] > 0`
  describes its domain nowhere else, and reading its source text would be a second
  implementation of the predicate that also breaks under minification.
- A **schema** may describe its own input when its provider carries the Standard JSON
  Schema trait, `schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' })`. That
  is a *separate* trait layered on Standard Schema V1, so it is optional and its
  coverage varies by provider; and it is lossy, because it reports bounds and `enum` but
  not refinements, transforms, or a `Date`.

So a schema arm can *propose* candidate inputs for a contract, and a predicate arm
cannot. The verdict is still the contract's either way: a proposed value is only
plausible until `validate` accepts it.

### The stability guarantee

The shape of `ContractMetadata` and `FeatureContracts` is stable for the major
version: fields may be added, but an existing field will not change meaning
without one. A precondition's `demands` is the composition the runtime evaluates —
conjunctions grouped by declaring class — and each arm within a group is whatever
you declared: a predicate, a schema, and the options passed alongside it. An arm
keeps its identity, so comparing it against the one you wrote works. The class tag
that decides the grouping is internal, so neither it nor the class it names appears
in a `DemandsGroup` or its `RegisteredDemands` entries.

## Contracts and your test suite

A contracted class already *is* a specification: `@demands` states what every
permitted call assumes, `@ensures` what it guarantees, and `@invariant` what holds
throughout. A test that restates one of those is a second copy of the same claim, and
the copy is the one that drifts.

Three roles split the work. A **requirements class** declares the contracts and does
not sequence them. A **specification driver** is a `Contracted` class with no state of
its own whose features take the objects they relate as arguments; it states what no
single class can, such as *a patron cannot hold a book that is already held*, using
`@demands` over its own arguments and `@ensures` over `oldArgs`. A **scenario** is a
test that supplies the inputs and shows the behaviour; it validates the
specification and does not provide it.

The rule for a test you already have:

- An arrange block that only establishes a precondition → the precondition belongs in
  `@demands`, and the test goes.
- An assertion that restates an `@ensures` or an `@invariant` → the test goes.
- A property spanning two objects → keep it as a scenario, and if it is not yet a
  declaration, add the driver that states it.
- A house rule over a set of classes → keep it; it reads `getContractMetadata` and no
  class's contracts can state it.
- A regression or an interaction with the environment → keep it; no contract can
  state either.

What contracts cannot do is *show behaviour*: they say a property must hold, never
what the system does or which inputs are interesting. So a sweep of inputs whose
verdicts are the contract's is still a test, and a property over inputs the contract
has already approved is still the strongest form of one. [Testing a contracted
class](./docs/testing.md) is the long form: arranging state, asserting a failure,
mocking, `async`, and generating inputs — including where a schema arm can propose
them and a predicate arm cannot.

## The order of assertions

When `obj.feature` is called the happy path is:

![image](./docs/happy-path.png)

The invariant is evaluated **twice** per successful call: once on entry and once on exit. Each of `@demands`, the feature body, and `@ensures` runs once. Accessors follow the same lifecycle as methods, and an accessor that reads another accessor or calls a method does not start a nested lifecycle. That means the nested feature's own contracts do not run; see [An internal call runs none of the callee's contracts](#an-internal-call-runs-none-of-the-callees-contracts).

An `async` feature follows the same order with the exit checks moved after the promise settles, so they observe the state the body actually reached; its failures reach the caller as a rejection. A generator applies the same order **once per step**, as described in [Generators](#generators).

The entry check is not redundant with `Contracted.new()`. Object state can be corrupted without going through a checked feature — via `Object.defineProperty`, by running with checked mode disabled and re-enabling it, or internally from a feature body. The entry check is what turns that into a precise error at the next public interaction rather than letting an invalid object keep operating.

Because the invariant is checked first, an invalid object reports its invariant violation rather than a precondition failure. That ordering is deliberate: the object is broken in a way that makes the caller's arguments moot.

If an error is thrown and there is no `@rescue` defined then the `@invariant` is checked before the error is raised to the caller. If the instance has become invalid, that invariant failure is what reaches the caller, with the original error as its `cause`.

If an error is thrown in the `@invariant` then the `@rescue` is executed, so a handler can restore the state. Without a handler, or once its attempts are spent, the failure is raised to the caller.

If an error is thrown in the `@demands` then the error is raised to the caller, and `@rescue` is not consulted. A precondition rejects a call that has not begun, so there is no body to resume. The exit `@invariant` is not checked either, because the feature body has not been entered and the instance cannot have changed.

If an error is thrown by the feature body or the `@ensures` then the `@rescue` is executed. If `retry` is called then the process starts from the beginning.

If the retried invocation fails, its `@rescue` is executed again, so the handler runs once per attempt. Retries are bounded by the `maxRetries` option; without it they are unbounded.

If `@rescue` throws an error or does not call `retry` then the `@invariant` is checked before the error is raised to the caller.

![image](./docs/order-of-assertions.png)

## The subject a predicate is called with

Every contract calls its predicate with a single object. Destructuring is what
makes the shape visible at the declaration, and it keeps every declaration to one
parameter so a `max-params: 1` configuration is satisfied.

| Contract | Subject fields |
| --- | --- |
| `@demands` | `{ self, args }` |
| `@ensures` | `{ self, args, old, oldArgs, result }` |
| `@invariant` | `{ self }` |
| `@rescue` | `{ self, error, args, retry, feature }` |

Bind the fields a predicate reads and omit the rest; the runtime supplies them all
whether or not the parameter list names them. A predicate that destructured its
arguments as `[x]` writes `({ args: [x] }) => x > 0`, so the body is unchanged.

The compiler rejects a parameter list that does not line up with the subject.
A two-parameter leftover fails with *Target signature provides too few arguments*:
`(self: Cart, [x]: [number]) => ...`. A one-parameter leftover is rejected
because the instance is not assignable to a `DemandsSubject`: `(self: Cart) =>
...`. Parameters typed `any` are the one case the compiler cannot check, and such
a predicate receives the subject object where it expects the instance.

`retry` is a field of the subject, so a handler that forwards its arguments
writes `({ args, retry }) => retry(...args)`.

The subject is **inferred**, so a predicate that reads instance state usually needs
no annotation at all:

```typescript
@demands(({ self, args }) => self.total + args[0] >= 0)  // `self` is the class, `args` is the call tuple
```

An annotation is only needed when the runtime subject differs from the call
signature. The one place that happens is a generator's `@ensures`, whose `args` is
the value the step yielded rather than the call arguments:

```typescript
@ensures(({ args: [yielded] }: EnsuresSubject<Counter, [number]>) => ...)
```

`result` always stays `unknown`, because a method's return type and a getter's
property type are both inference sites for it and the compiler would resolve it to
their intersection. Name it on the subject when a predicate needs more.

## Further Reading

- [Design by Contract](https://en.wikipedia.org/wiki/Design_by_contract)
- [Liskov Substitution Principle](https://en.wikipedia.org/wiki/Liskov_substitution_principle)
- [Object-Oriented Software Construction](https://en.wikipedia.org/wiki/Object-Oriented_Software_Construction)
