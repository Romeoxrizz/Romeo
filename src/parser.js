// Romeo parser: recursive descent over the token stream, producing a small AST.
//
//   program := (fnDecl | constDecl | structDecl | enumDecl | traitDecl | implDecl)*
//   traitDecl  := 'trait' IDENT '{' methodSig* '}'
//   methodSig  := 'fn' IDENT '(' 'self' (',' param)* ')' ('->' type)?
//   implDecl   := 'impl' IDENT 'for' type '{' methodDecl* '}'
//   methodDecl := 'fn' IDENT '(' 'self' (',' param)* ')' ('->' type)? ('needs' '{' IDENT (',' IDENT)* '}')? block
//   constDecl  := 'const' IDENT (':' type)? '=' expr
//   fnDecl     := 'fn' IDENT typeParams? '(' params? ')' ('->' type)? ('needs' '{' IDENT (',' IDENT)* '}')? block
//   typeParams := '<' IDENT (':' IDENT ('+' IDENT)*)? (',' ...)* '>'
//   structDecl := 'struct' IDENT '{' (IDENT ':' type (',' IDENT ':' type)* ','?)? '}'
//   enumDecl   := 'enum' IDENT '{' variant (',' variant)* ','? '}'
//   variant    := IDENT ('(' type (',' type)* ')')?
//   block      := '{' stmt* tailExpr? '}'
//   stmt       := 'let' IDENT (':' type)? '=' expr
//               | IDENT ('=' | '+=' | '-=' | '*=' | '/=' | '%=') expr
//               | expr '[' expr ']' '=' expr
//               | expr '.' IDENT '=' expr
//               | 'while' expr block
//               | 'for' IDENT 'in' expr ('..' | '..=') expr block
//               | 'for' IDENT 'in' expr block              (iterate an array's elements)
//               | 'break' | 'continue'
//               | 'return' expr?
//               | expr                    (calls, if-expressions and match-expressions only)
//   expr       := ifExpr | matchExpr | binary expression over unary/postfix/primary
//   matchExpr  := 'match' expr '{' pattern '=>' (block | expr) (',' pattern '=>' (block | expr))* ','? '}'
//   pattern    := '_' | IDENT | literal | '-' (INT | FLOAT) | IDENT '::' IDENT ('(' pattern (',' pattern)* ')')?
//   postfix    := primary ('[' expr ']' | '.' IDENT | '.' IDENT '(' args ')' | 'as' type)*
//   type       := 'i32' | 'f64' | 'bool' | 'str' | IDENT | '[' type ';' (INT | IDENT) ']'
import { RomeoError } from './errors.js'
import { lex } from './lexer.js'
import { isIndented, lexIndented } from './indent.js'

const TYPES = new Set(['i32', 'f64', 'bool', 'str'])
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%='])

class Parser {
  constructor(tokens) {
    this.tokens = tokens
    this.pos = 0
    // When true, `IDENT {` is not parsed as a struct literal. Used for the condition /
    // scrutinee / range header of if, while, for and match, where `{` opens the body.
    this.noStructLiteral = false
  }

  // Parse an expression with struct literals disabled (a header position).
  parseExprNoStruct() {
    const saved = this.noStructLiteral
    this.noStructLiteral = true
    try { return this.parseExpr() } finally { this.noStructLiteral = saved }
  }

  // Parse a parenthesised, bracketed or argument expression where struct literals are
  // allowed again even if the surrounding expression is a header.
  parseExprAllowStruct() {
    const saved = this.noStructLiteral
    this.noStructLiteral = false
    try { return this.parseExpr() } finally { this.noStructLiteral = saved }
  }

  peek(offset = 0) { return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)] }

  next() {
    const t = this.tokens[this.pos]
    if (this.pos < this.tokens.length - 1) this.pos += 1
    return t
  }

  is(value, offset = 0) {
    const t = this.peek(offset)
    return (t.type === 'op' || t.type === 'kw') && t.value === value
  }

  eat(value) {
    if (this.is(value)) return this.next()
    return null
  }

  expect(value, what = `'${value}'`) {
    if (this.is(value)) return this.next()
    const t = this.peek()
    throw new RomeoError(`expected ${what}, found ${describe(t)}`, t.line, t.col)
  }

  expectIdent(what = 'identifier') {
    const t = this.peek()
    if (t.type === 'ident') return this.next()
    throw new RomeoError(`expected ${what}, found ${describe(t)}`, t.line, t.col)
  }

  // '<' type (',' type)* '>' — type arguments of a generic type name.
  parseTypeArgs() {
    this.expect('<', "'<' before type arguments")
    const args = []
    for (;;) {
      args.push(this.parseType())
      if (!this.eat(',')) break
    }
    this.expect('>', "'>' after type arguments")
    return args
  }

  // type := 'i32' | 'f64' | 'bool' | 'str' | IDENT ('<' type (',' type)* '>')? | '[' type ';' (INT | IDENT) ']'
  // Array lengths and named types stay unresolved here; the checker resolves them.
  parseType() {
    const t = this.peek()
    if (t.type === 'kw' && TYPES.has(t.value)) { this.next(); return t.value }
    if (t.type === 'ident') {
      this.next()
      if (this.is('<')) {
        const args = this.parseTypeArgs()
        return { kind: 'name', name: t.value, args, line: t.line, col: t.col }
      }
      return { kind: 'name', name: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'op' && t.value === '[') {
      this.next()
      const elem = this.parseType()
      this.expect(';', "';' after the array element type")
      const lenTok = this.peek()
      let len
      if (lenTok.type === 'int') {
        this.next()
        len = lenTok.value
      } else if (lenTok.type === 'ident') {
        this.next()
        len = { name: lenTok.value, line: lenTok.line, col: lenTok.col }
      } else {
        throw new RomeoError(`expected an array length (an integer literal or a const name), found ${describe(lenTok)}`, lenTok.line, lenTok.col)
      }
      this.expect(']', "']' after the array length")
      return { kind: 'array', elem, len, line: t.line, col: t.col }
    }
    throw new RomeoError(`expected a type (i32, f64, bool, str, a struct/enum name, Name<Args> or [T; N]), found ${describe(t)}`, t.line, t.col)
  }

  parseProgram() {
    const fns = []
    const consts = []
    const structs = []
    const enums = []
    const traits = []
    const impls = []
    while (this.peek().type !== 'eof') {
      const t = this.peek()
      if (t.type === 'kw' && t.value === 'fn') {
        fns.push(this.parseFn())
      } else if (t.type === 'kw' && t.value === 'const') {
        consts.push(this.parseConst())
      } else if (t.type === 'kw' && t.value === 'struct') {
        structs.push(this.parseStructDecl())
      } else if (t.type === 'kw' && t.value === 'enum') {
        enums.push(this.parseEnumDecl())
      } else if (t.type === 'kw' && t.value === 'trait') {
        traits.push(this.parseTraitDecl())
      } else if (t.type === 'kw' && t.value === 'impl') {
        impls.push(this.parseImplDecl())
      } else {
        throw new RomeoError(`expected 'fn', 'const', 'struct', 'enum', 'trait' or 'impl' at the top level, found ${describe(t)}`, t.line, t.col)
      }
    }
    return { kind: 'program', consts, fns, structs, enums, traits, impls }
  }

  parseConst() {
    const kw = this.expect('const')
    const nameTok = this.expectIdent('constant name')
    let type = null
    if (this.eat(':')) type = this.parseType()
    this.expect('=', "'=' after the constant name")
    const init = this.parseExpr()
    return { kind: 'const', name: nameTok.value, type, init, line: kw.line, col: kw.col }
  }

  parseStructDecl() {
    const kw = this.expect('struct')
    const nameTok = this.expectIdent('struct name')
    const typeParams = this.is('<') ? this.parseTypeParams() : []
    this.expect('{')
    const fields = []
    while (!this.is('}')) {
      const t = this.peek()
      if (t.type === 'eof') throw new RomeoError("unterminated struct: expected '}'", kw.line, kw.col)
      const f = this.expectIdent('field name')
      this.expect(':', "':' after the field name")
      const type = this.parseType()
      fields.push({ name: f.value, type, line: f.line, col: f.col })
      if (this.eat(',')) continue
      if (!this.is('}')) {
        const after = this.peek()
        throw new RomeoError(`expected ',' or '}' after field '${f.value}', found ${describe(after)}`, after.line, after.col)
      }
    }
    this.expect('}')
    return { kind: 'struct', name: nameTok.value, typeParams, fields, line: kw.line, col: kw.col }
  }

  parseEnumDecl() {
    const kw = this.expect('enum')
    const nameTok = this.expectIdent('enum name')
    const typeParams = this.is('<') ? this.parseTypeParams() : []
    this.expect('{')
    const variants = []
    while (!this.is('}')) {
      const t = this.peek()
      if (t.type === 'eof') throw new RomeoError("unterminated enum: expected '}'", kw.line, kw.col)
      const v = this.expectIdent('variant name')
      const fields = []
      if (this.eat('(')) {
        if (!this.is(')')) {
          for (;;) {
            fields.push(this.parseType())
            if (!this.eat(',')) break
          }
        }
        this.expect(')')
      }
      variants.push({ name: v.value, fields, line: v.line, col: v.col })
      if (this.eat(',')) continue
      if (!this.is('}')) {
        const after = this.peek()
        throw new RomeoError(`expected ',' or '}' after variant '${v.value}', found ${describe(after)}`, after.line, after.col)
      }
    }
    this.expect('}')
    if (variants.length === 0) {
      throw new RomeoError(`enum '${nameTok.value}' must declare at least one variant`, kw.line, kw.col)
    }
    return { kind: 'enum', name: nameTok.value, typeParams, variants, line: kw.line, col: kw.col }
  }

  // typeParams := '<' IDENT (':' IDENT ('+' IDENT)*)? (',' IDENT (':' ...)?)* '>'
  // A bound names a trait: `fn show<T: Display>(x: T)`. Bounds are checked when the
  // type arguments are inferred at the call site. Type arguments at call sites are
  // inferred from parameter types; explicit `f<i32>(x)` is deliberately not part of the
  // grammar (it would be ambiguous with less-than).
  parseTypeParams() {
    this.expect('<')
    const typeParams = []
    for (;;) {
      const p = this.expectIdent('type parameter name')
      const bounds = []
      if (this.eat(':')) {
        for (;;) {
          const b = this.expectIdent('trait name')
          bounds.push({ name: b.value, line: b.line, col: b.col })
          if (!this.eat('+')) break
        }
      }
      typeParams.push({ name: p.value, bounds, line: p.line, col: p.col })
      if (!this.eat(',')) break
    }
    this.expect('>', "'>' after type parameters")
    return typeParams
  }

  // '(' param (',' param)* ')'. `self` without a type is a receiver and is only
  // accepted in trait and impl methods.
  parseParams(allowSelf) {
    this.expect('(')
    const params = []
    if (!this.is(')')) {
      for (;;) {
        const p = this.expectIdent('parameter name')
        if (allowSelf && p.value === 'self' && !this.is(':')) {
          params.push({ name: 'self', type: null, isSelf: true, line: p.line, col: p.col })
        } else {
          this.expect(':')
          const type = this.parseType()
          params.push({ name: p.value, type, line: p.line, col: p.col })
        }
        if (!this.eat(',')) break
      }
    }
    this.expect(')')
    return params
  }

  parseTraitDecl() {
    const kw = this.expect('trait')
    const nameTok = this.expectIdent('trait name')
    if (this.is('<')) {
      throw new RomeoError('generic traits are not supported yet; traits have no type parameters', kw.line, kw.col)
    }
    this.expect('{')
    const methods = []
    while (!this.is('}')) {
      const t = this.peek()
      if (t.type === 'eof') throw new RomeoError("unterminated trait: expected '}'", kw.line, kw.col)
      this.expect('fn', "'fn' or '}' in trait body")
      const m = this.expectIdent('method name')
      if (this.is('<')) {
        throw new RomeoError(`generic methods are not supported; method '${m.value}' cannot have type parameters`, m.line, m.col)
      }
      const params = this.parseParams(true)
      if (params.length === 0 || !params[0].isSelf) {
        throw new RomeoError(`method '${m.value}' in trait '${nameTok.value}' must start with a 'self' parameter`, m.line, m.col)
      }
      let ret = null
      if (this.eat('->')) ret = this.parseType()
      if (this.is('needs')) {
        throw new RomeoError(`trait method '${m.value}' cannot declare needs; effects come from each impl method`, m.line, m.col)
      }
      if (this.is('{')) {
        throw new RomeoError(`trait method '${m.value}' declares a signature only; write its body in an 'impl ${nameTok.value} for Type' block`, this.peek().line, this.peek().col)
      }
      methods.push({ kind: 'traitMethod', name: m.value, params, ret, line: m.line, col: m.col })
    }
    this.expect('}')
    return { kind: 'trait', name: nameTok.value, methods, line: kw.line, col: kw.col }
  }

  parseImplDecl() {
    const kw = this.expect('impl')
    const traitTok = this.expectIdent('trait name')
    if (this.is('<')) {
      throw new RomeoError('generic impls are not supported yet; implement a trait for one concrete type', traitTok.line, traitTok.col)
    }
    this.expect('for', "'for' after the trait name")
    const target = this.parseType()
    this.expect('{')
    const methods = []
    while (!this.is('}')) {
      const t = this.peek()
      if (t.type === 'eof') throw new RomeoError("unterminated impl: expected '}'", kw.line, kw.col)
      methods.push(this.parseImplMethod())
    }
    this.expect('}')
    return { kind: 'impl', traitName: traitTok.value, target, methods, line: kw.line, col: kw.col }
  }

  parseImplMethod() {
    const kw = this.expect('fn')
    const nameTok = this.expectIdent('method name')
    if (this.is('<')) {
      throw new RomeoError(`generic methods are not supported; method '${nameTok.value}' cannot have type parameters`, nameTok.line, nameTok.col)
    }
    const params = this.parseParams(true)
    if (params.length === 0 || !params[0].isSelf) {
      throw new RomeoError(`method '${nameTok.value}' must start with a 'self' parameter`, nameTok.line, nameTok.col)
    }
    let ret = null
    if (this.eat('->')) ret = this.parseType()
    const needs = []
    if (this.eat('needs')) {
      this.expect('{')
      if (!this.is('}')) {
        for (;;) {
          const e = this.expectIdent('effect name')
          needs.push({ name: e.value, line: e.line, col: e.col })
          if (!this.eat(',')) break
        }
      }
      this.expect('}')
      if (needs.length === 0) {
        throw new RomeoError('empty needs { } block; remove it if the function has no effects', kw.line, kw.col)
      }
    }
    const body = this.parseBlock()
    return { kind: 'fn', name: nameTok.value, typeParams: [], params, ret, needs, body, line: nameTok.line, col: nameTok.col }
  }

  parseFn() {
    const kw = this.expect('fn')
    const nameTok = this.expectIdent('function name')
    const typeParams = this.is('<') ? this.parseTypeParams() : []
    const params = this.parseParams(false)
    let ret = null
    if (this.eat('->')) ret = this.parseType()
    const needs = []
    if (this.eat('needs')) {
      this.expect('{')
      if (!this.is('}')) {
        for (;;) {
          const e = this.expectIdent('effect name')
          needs.push({ name: e.value, line: e.line, col: e.col })
          if (!this.eat(',')) break
        }
      }
      this.expect('}')
      if (needs.length === 0) {
        throw new RomeoError('empty needs { } block; remove it if the function has no effects', kw.line, kw.col)
      }
    }
    const body = this.parseBlock()
    return { kind: 'fn', name: nameTok.value, typeParams, params, ret, needs, body, line: nameTok.line, col: nameTok.col }
  }

  parseBlock() {
    const open = this.expect('{')
    const saved = this.noStructLiteral
    this.noStructLiteral = false // inside a block, `Name { ... }` is always a struct literal
    try {
      const stmts = []
      let tail = null
      while (!this.is('}')) {
        const t = this.peek()
        if (t.type === 'eof') throw new RomeoError("unterminated block: expected '}'", open.line, open.col)

        if (t.type === 'kw' && t.value === 'let') {
          stmts.push(this.parseLet())
        } else if (t.type === 'kw' && t.value === 'return') {
          stmts.push(this.parseReturn())
        } else if (t.type === 'kw' && t.value === 'while') {
          stmts.push(this.parseWhile())
        } else if (t.type === 'kw' && t.value === 'for') {
          stmts.push(this.parseFor())
        } else if (t.type === 'kw' && t.value === 'break') {
          this.next()
          stmts.push({ kind: 'break', line: t.line, col: t.col })
        } else if (t.type === 'kw' && t.value === 'continue') {
          this.next()
          stmts.push({ kind: 'continue', line: t.line, col: t.col })
        } else if (t.type === 'kw' && t.value === 'const') {
          throw new RomeoError('const declarations are only allowed at the top level', t.line, t.col)
        } else if (t.type === 'ident' && this.peek(1).type === 'op' && ASSIGN_OPS.has(this.peek(1).value)) {
          stmts.push(this.parseAssign())
        } else {
          const expr = this.parseExpr()
          if ((expr.kind === 'index' || expr.kind === 'field') && this.peek().type === 'op' && ASSIGN_OPS.has(this.peek().value)) {
            const opTok = this.next()
            if (opTok.value !== '=') {
              const arith = opTok.value.slice(0, -1)
              const message = expr.kind === 'field'
                ? `compound assignment to a struct field is not supported; write ${describeTarget(expr)} = ${describeTarget(expr)} ${arith} ... instead`
                : `compound assignment to an array element is not supported; write a[i] = a[i] ${arith} ... instead`
              throw new RomeoError(message, opTok.line, opTok.col)
            }
            const value = this.parseExpr()
            stmts.push({ kind: expr.kind === 'field' ? 'fieldAssign' : 'indexAssign', target: expr, value, line: opTok.line, col: opTok.col })
          } else if (this.is('}')) {
            tail = expr
          } else if (expr.kind === 'if' || expr.kind === 'call' || expr.kind === 'methodCall' || expr.kind === 'match') {
            stmts.push({ kind: 'expr', expr, line: expr.line, col: expr.col })
          } else {
            const after = this.peek()
            throw new RomeoError('only a call, if or match can be a statement here; did you mean to assign or return this value?', after.line, after.col)
          }
        }
      }
      this.expect('}')
      return { kind: 'block', stmts, tail, line: open.line, col: open.col }
    } finally {
      this.noStructLiteral = saved
    }
  }

  parseLet() {
    const kw = this.expect('let')
    const nameTok = this.expectIdent('variable name')
    let type = null
    if (this.eat(':')) type = this.parseType()
    this.expect('=', "'=' after the variable name")
    const init = this.parseExpr()
    return { kind: 'let', name: nameTok.value, type, init, line: kw.line, col: kw.col }
  }

  parseAssign() {
    const nameTok = this.next()
    const op = this.next()
    const value = this.parseExpr()
    return { kind: 'assign', name: nameTok.value, op: op.value, value, line: nameTok.line, col: nameTok.col }
  }

  parseWhile() {
    const kw = this.expect('while')
    const cond = this.parseExprNoStruct()
    const body = this.parseBlock()
    return { kind: 'while', cond, body, line: kw.line, col: kw.col }
  }

  parseFor() {
    const kw = this.expect('for')
    const nameTok = this.expectIdent('loop variable name')
    this.expect('in', "'in' after the loop variable")
    const start = this.parseExprNoStruct()
    // `for x in array { ... }`: no range operator, the expression is the iterable.
    if (this.is('{')) {
      const body = this.parseBlock()
      return { kind: 'forEach', varName: nameTok.value, iterable: start, body, line: kw.line, col: kw.col }
    }
    let inclusive
    if (this.eat('..')) inclusive = false
    else if (this.eat('..=')) inclusive = true
    else {
      const t = this.peek()
      throw new RomeoError(`expected '..', '..=' or '{' after the for-in expression, found ${describe(t)}`, t.line, t.col)
    }
    const end = this.parseExprNoStruct()
    const body = this.parseBlock()
    return { kind: 'for', varName: nameTok.value, start, end, inclusive, body, line: kw.line, col: kw.col }
  }

  parseReturn() {
    const kw = this.expect('return')
    if (this.is('}')) return { kind: 'return', value: null, line: kw.line, col: kw.col }
    const value = this.parseExpr()
    return { kind: 'return', value, line: kw.line, col: kw.col }
  }

  // A pipeline passes its value as the first argument of the next function.
  parseExpr() {
    let value = this.parseOr()
    while (this.eat('|>')) {
      const name = this.expectIdent('function name after |>') 
      const args = this.is('(') ? this.parseCallArgs() : []
      value = { kind: 'call', name: name.value, args: [value, ...args], line: name.line, col: name.col }
    }
    return value
  }

  parseOr() {
    let left = this.parseAnd()
    while (this.is('||')) {
      const op = this.next()
      left = { kind: 'binary', op: '||', left, right: this.parseAnd(), line: op.line, col: op.col }
    }
    return left
  }

  parseAnd() {
    let left = this.parseEquality()
    while (this.is('&&')) {
      const op = this.next()
      left = { kind: 'binary', op: '&&', left, right: this.parseEquality(), line: op.line, col: op.col }
    }
    return left
  }

  parseEquality() {
    let left = this.parseComparison()
    while (this.is('==') || this.is('!=')) {
      const op = this.next()
      left = { kind: 'binary', op: op.value, left, right: this.parseComparison(), line: op.line, col: op.col }
    }
    return left
  }

  parseComparison() {
    let left = this.parseAdditive()
    while (this.is('<') || this.is('<=') || this.is('>') || this.is('>=')) {
      const op = this.next()
      left = { kind: 'binary', op: op.value, left, right: this.parseAdditive(), line: op.line, col: op.col }
    }
    return left
  }

  parseAdditive() {
    let left = this.parseMultiplicative()
    while (this.is('+') || this.is('-')) {
      const op = this.next()
      left = { kind: 'binary', op: op.value, left, right: this.parseMultiplicative(), line: op.line, col: op.col }
    }
    return left
  }

  parseMultiplicative() {
    let left = this.parseUnary()
    while (this.is('*') || this.is('/') || this.is('%')) {
      const op = this.next()
      left = { kind: 'binary', op: op.value, left, right: this.parseUnary(), line: op.line, col: op.col }
    }
    return left
  }

  parseUnary() {
    if (this.is('-') || this.is('!')) {
      const op = this.next()
      // -2147483648 is the one literal that does not fit in i32 positively. Intercept it
      // before recursing, so the inner parseUnary does not reject the bare literal.
      if (op.value === '-' && this.peek().type === 'int' && this.peek().value === 2147483648) {
        this.next()
        return { kind: 'int', value: -2147483648, line: op.line, col: op.col }
      }
      const operand = this.parseUnary()
      return { kind: 'unary', op: op.value, expr: operand, line: op.line, col: op.col }
    }
    const e = this.parsePostfix()
    // A bare 2147483648 error; inside a cast/index it is caught by the checker.
    if (e.kind === 'int' && e.value === 2147483648) throw outOfRange(e)
    return e
  }

  // primary followed by any number of '[index]', '.field' and 'as type'.
  parsePostfix() {
    let e = this.parsePrimary()
    for (;;) {
      if (this.is('[')) {
        const open = this.next()
        const index = this.parseExprAllowStruct()
        this.expect(']', "']' after the array index")
        e = { kind: 'index', target: e, index, line: open.line, col: open.col }
      } else if (this.is('.')) {
        const dot = this.next()
        const nameTok = this.expectIdent('field or method name')
        if (this.is('(')) {
          const args = this.parseCallArgs()
          e = { kind: 'methodCall', target: e, name: nameTok.value, args, line: dot.line, col: dot.col }
        } else {
          e = { kind: 'field', target: e, name: nameTok.value, line: dot.line, col: dot.col }
        }
      } else if (this.is('as')) {
        const asTok = this.next()
        const toType = this.parseType()
        e = { kind: 'cast', expr: e, toType, line: asTok.line, col: asTok.col }
      } else {
        return e
      }
    }
  }

  parsePrimary() {
    const t = this.peek()

    if (t.type === 'int') {
      this.next()
      return { kind: 'int', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'float') {
      this.next()
      return { kind: 'float', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'str') {
      this.next()
      return { kind: 'str', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'kw' && (t.value === 'true' || t.value === 'false')) {
      this.next()
      return { kind: 'bool', value: t.value === 'true', line: t.line, col: t.col }
    }
    if (t.type === 'kw' && t.value === 'if') return this.parseIf()
    if (t.type === 'kw' && t.value === 'match') return this.parseMatch()
    if (t.type === 'op' && t.value === '(') {
      this.next()
      const e = this.parseExprAllowStruct() // parentheses re-enable struct literals in headers
      this.expect(')')
      return e
    }
    if (t.type === 'op' && t.value === '[') return this.parseArrayLiteral()
    if (t.type === 'ident') {
      this.next()
      if (this.is('::')) {
        this.next()
        // Generic enum construction may give explicit type arguments:
        // Option::<i32>::None. In a pattern the type comes from the matched value.
        let explicitArgs = null
        if (this.is('<')) {
          explicitArgs = this.parseTypeArgs()
          this.expect('::', "'::' after type arguments, before the variant name")
        }
        const variantTok = this.expectIdent('variant name')
        const args = this.is('(') ? this.parseCallArgs() : []
        return { kind: 'enumCtor', enumName: t.value, variant: variantTok.value, args, explicitArgs, line: t.line, col: t.col }
      }
      if (this.is('(')) {
        const args = this.parseCallArgs()
        return { kind: 'call', name: t.value, args, line: t.line, col: t.col }
      }
      if (this.is('{') && !this.noStructLiteral) return this.parseStructLiteral(t)
      return { kind: 'var', name: t.value, line: t.line, col: t.col }
    }
    throw new RomeoError(`expected an expression, found ${describe(t)}`, t.line, t.col)
  }

  // '(' expr (',' expr)* ')' — struct literals are allowed inside arguments even when
  // the call itself is part of a header expression.
  parseCallArgs() {
    const saved = this.noStructLiteral
    this.noStructLiteral = false
    try {
      this.expect('(')
      const args = []
      if (!this.is(')')) {
        for (;;) {
          args.push(this.parseExpr())
          if (!this.eat(',')) break
        }
      }
      this.expect(')')
      return args
    } finally {
      this.noStructLiteral = saved
    }
  }

  // 'TypeName { field: expr, ... }' with an optional trailing comma. The type name must
  // already have been consumed as `nameTok`.
  parseStructLiteral(nameTok) {
    const open = this.expect('{')
    const fields = []
    if (!this.is('}')) {
      for (;;) {
        const f = this.expectIdent('field name')
        this.expect(':', "':' after the field name")
        const value = this.parseExprAllowStruct()
        fields.push({ name: f.value, value, line: f.line, col: f.col })
        if (!this.eat(',')) {
          if (this.is('}')) break
          const after = this.peek()
          throw new RomeoError(`expected ',' or '}' in struct literal, found ${describe(after)}`, after.line, after.col)
        }
        if (this.is('}')) break
      }
    }
    this.expect('}')
    return { kind: 'structLit', structName: nameTok.value, fields, line: nameTok.line, col: nameTok.col }
  }

  // '[e1, e2, ...]' or '[value; count]'. The count is an integer literal or a const name.
  parseArrayLiteral() {
    const open = this.expect('[')
    if (this.is(']')) {
      throw new RomeoError('empty array literals ([]) are not supported; write at least one element, or use [value; count]', open.line, open.col)
    }
    const saved = this.noStructLiteral
    this.noStructLiteral = false
    try {
      return this.parseArrayLiteralItems(open)
    } finally {
      this.noStructLiteral = saved
    }
  }

  parseArrayLiteralItems(open) {
    const first = this.parseExpr()
    if (this.eat(';')) {
      const countTok = this.peek()
      let count
      if (countTok.type === 'int') {
        this.next()
        count = countTok.value
      } else if (countTok.type === 'ident') {
        this.next()
        count = { name: countTok.value, line: countTok.line, col: countTok.col }
      } else {
        throw new RomeoError(`expected an array length (an integer literal or a const name), found ${describe(countTok)}`, countTok.line, countTok.col)
      }
      this.expect(']', "']' after the repeat count")
      return { kind: 'arrayRepeat', value: first, count, line: open.line, col: open.col }
    }
    const items = [first]
    while (this.eat(',')) {
      if (this.is(']')) break
      items.push(this.parseExpr())
    }
    this.expect(']', "']' after the array elements")
    return { kind: 'arrayLit', items, line: open.line, col: open.col }
  }

  // 'match' expr '{' pattern '=>' (block | expr) (',' ...)* ','? '}'
  parseMatch() {
    const kw = this.expect('match')
    const scrutinee = this.parseExprNoStruct()
    this.expect('{', "'{' after the value being matched")
    const arms = []
    if (this.is('}')) {
      throw new RomeoError('match must have at least one arm', kw.line, kw.col)
    }
    while (!this.is('}')) {
      const pattern = this.parsePattern()
      this.expect('=>', "'=>' after the match pattern")
      const body = this.is('{') ? this.parseBlock() : this.parseExprAllowStruct()
      arms.push({ pattern, body, line: pattern.line, col: pattern.col })
      if (this.eat(',')) continue
      if (this.is('}')) break
      const t = this.peek()
      throw new RomeoError(`expected ',' or '}' after match arm, found ${describe(t)}`, t.line, t.col)
    }
    this.expect('}')
    return { kind: 'match', scrutinee, arms, line: kw.line, col: kw.col }
  }

  parsePattern() {
    const t = this.peek()
    if (t.type === 'ident' && t.value === '_') {
      this.next()
      return { kind: 'wildcard', line: t.line, col: t.col }
    }
    if (t.type === 'ident') {
      this.next()
      if (this.is('::')) {
        this.next()
        const variantTok = this.expectIdent('variant name')
        const args = []
        if (this.eat('(')) {
          if (!this.is(')')) {
            for (;;) {
              args.push(this.parsePattern())
              if (!this.eat(',')) break
            }
          }
          this.expect(')')
        }
        return { kind: 'enum', enumName: t.value, variant: variantTok.value, args, line: t.line, col: t.col }
      }
      if (this.is('{')) {
        throw new RomeoError('struct patterns are not supported yet; match on a field or use a wildcard', t.line, t.col)
      }
      return { kind: 'bind', name: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'int') {
      this.next()
      if (t.value === 2147483648) throw outOfRange(t)
      return { kind: 'int', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'float') {
      this.next()
      return { kind: 'float', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'str') {
      this.next()
      return { kind: 'str', value: t.value, line: t.line, col: t.col }
    }
    if (t.type === 'kw' && (t.value === 'true' || t.value === 'false')) {
      this.next()
      return { kind: 'bool', value: t.value === 'true', line: t.line, col: t.col }
    }
    if (t.type === 'op' && t.value === '-' && (this.peek(1).type === 'int' || this.peek(1).type === 'float')) {
      const minus = this.next()
      const num = this.next()
      if (num.type === 'float') return { kind: 'float', value: -num.value, line: minus.line, col: minus.col }
      if (num.value === 2147483648) return { kind: 'int', value: -2147483648, line: minus.line, col: minus.col }
      return { kind: 'int', value: -num.value, line: minus.line, col: minus.col }
    }
    throw new RomeoError(`expected a pattern (_, a name, a literal, or Enum::Variant(...)), found ${describe(t)}`, t.line, t.col)
  }

  parseIf() {
    const kw = this.expect('if')
    const cond = this.parseExprNoStruct()
    const thenBlock = this.parseBlock()
    let elseBranch = null
    if (this.eat('else')) {
      elseBranch = this.is('if') ? this.parseIf() : this.parseBlock()
    }
    return { kind: 'if', cond, then: thenBlock, else: elseBranch, line: kw.line, col: kw.col }
  }
}

// Render a simple field target for the parser's hint messages (p.x, a.b.c).
function describeTarget(e) {
  if (e.kind === 'field') return describeTarget(e.target) + '.' + e.name
  if (e.kind === 'var') return e.name
  return 'value'
}

function outOfRange(node) {
  return new RomeoError(`integer literal out of i32 range: ${node.value} (write -2147483648 as a negative literal, or use a smaller value)`, node.line, node.col)
}

function describe(t) {
  if (t.type === 'eof') return 'end of file'
  if (t.type === 'int') return `number '${t.text}'`
  if (t.type === 'float') return `number '${t.text}'`
  if (t.type === 'str') return 'string literal'
  if (t.type === 'ident') return `'${t.value}'`
  return `'${t.value}'`
}

export function parse(source) {
  return new Parser(isIndented(source) ? lexIndented(source) : lex(source)).parseProgram()
}
