/*
 * 源码分析器：把一个「外层 IIFE 的源文件」拆成顶层单元（unit），并做
 * 作用域感知的引用 / 赋值统计。供拆分规划（tools/split.mjs）与等价性
 * 校验（tools/equivalence.mjs）使用。只依赖 acorn。
 *
 * 关键概念
 *   unit   顶层语句：函数声明 / 变量声明 / 其余语句（合成名字 «stmt:xxx»）
 *   role   标识符角色 read | assign | local | member | key | decl
 *          read = 引用到顶层名字；assign = 给顶层名字重新赋值（跨模块非法）
 *   var / let 分开记：var 落函数作用域，let/const 落块作用域，避免误判遮蔽
 */
import { parse } from 'acorn';

const SKIP_KEYS = new Set(['loc', 'range', 'start', 'end', 'type', 'raw']);

export function findIife(ast) {
  for (const stmt of ast.body) {
    let n = stmt.type === 'ExpressionStatement' ? stmt.expression : stmt;
    if (!n || n.type !== 'CallExpression') continue;
    const callee = n.callee;
    if (!callee) continue;
    if (callee.type === 'FunctionExpression' || callee.type === 'ArrowFunctionExpression') {
      return { call: n, fn: callee, params: callee.params, args: n.arguments };
    }
    if (callee.type === 'UnaryExpression' && callee.argument &&
        (callee.argument.type === 'FunctionExpression' || callee.argument.type === 'ArrowFunctionExpression')) {
      return { call: n, fn: callee.argument, params: callee.argument.params, args: n.arguments };
    }
  }
  return null;
}

export function collectUnits(bodyStatements) {
  const units = [];
  let synth = 0;
  for (const stmt of bodyStatements) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id) {
      units.push({ name: stmt.id.name, kind: 'function', node: stmt, declares: [stmt.id.name] });
    } else if (stmt.type === 'VariableDeclaration') {
      const names = stmt.declarations.map((d) => (d.id.type === 'Identifier' ? d.id.name : `«pattern_${synth++}»`));
      units.push({ name: names[0], kind: stmt.kind, node: stmt, declares: names });
    } else if (stmt.type === 'ClassDeclaration' && stmt.id) {
      units.push({ name: stmt.id.name, kind: 'class', node: stmt, declares: [stmt.id.name] });
    } else {
      units.push({ name: syntheticName(stmt, synth++), kind: 'stmt', node: stmt, declares: [] });
    }
  }
  // 合成名字去重（原型方法常见重名，例如两个 «proto:options»）
  const seen = new Map();
  for (const u of units) {
    if (!u.name.startsWith('«')) continue;
    const n = (seen.get(u.name) || 0) + 1;
    seen.set(u.name, n);
    if (n > 1) u.name = `${u.name}#${n}`;
  }
  return units;
}

/** 给匿名顶层语句起个能认出来的名字 */
function syntheticName(stmt, index) {
  if (stmt.type === 'ExpressionStatement') {
    const expr = stmt.expression;
    // X.prototype.method = function () {…}
    if (expr.type === 'AssignmentExpression' && expr.left.type === 'MemberExpression') {
      const obj = expr.left.object;
      if (obj.type === 'MemberExpression' && obj.property.type === 'Identifier' &&
          obj.property.name === 'prototype' && expr.left.property.type === 'Identifier') {
        return `«proto:${obj.object.name || '?'}.${expr.left.property.name}»`;
      }
      // X.prototype = Object.create(...) 之类
      if (obj.type === 'Identifier' && expr.left.property.type === 'Identifier') {
        return `«assign:${obj.name}.${expr.left.property.name}»`;
      }
      // global.XxxFeature = {…}（obj 是成员表达式，例如 global.foo）
      if (obj.type === 'MemberExpression' && expr.left.property.type === 'Identifier') {
        return `«assign:${expr.left.property.name}»`;
      }
    }
    if (expr.type === 'CallExpression' && expr.callee.type === 'Identifier') {
      return `«call:${expr.callee.name}»`;
    }
    if (expr.type === 'Identifier') return `«ref:${expr.name}»`;
    if (expr.type === 'Literal') return `«literal:${String(expr.value).slice(0, 20)}»`;
  }
  return `«stmt_${index}»`;
}

/**
 * 作用域感知遍历。
 * rootNodes 里每个节点独立分析（每个顶层单元一个干净的作用域栈）。
 */
export function walkScopes(rootNodes, { onIdent } = {}) {
  const scopes = []; // {names:Set, fn:boolean}
  const declare = (name, kind) => {
    if (!scopes.length) return;
    if (kind === 'let') {
      scopes[scopes.length - 1].names.add(name);
      return;
    }
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].fn) {
        scopes[i].names.add(name);
        return;
      }
    }
    scopes[scopes.length - 1].names.add(name);
  };
  const isLocal = (name) => scopes.some((s) => s.names.has(name));
  const report = (name, role, node) => onIdent && onIdent(name, role, node);

  const push = (fn) => scopes.push({ names: new Set(), fn });
  const pop = () => scopes.pop();

  function node(n) {
    if (!n) return;
    switch (n.type) {
      case 'Identifier':
        return report(n.name, isLocal(n.name) ? 'local' : 'read', n);
      case 'MemberExpression':
        expr(n.object);
        if (n.computed) expr(n.property);
        else if (n.property.type === 'Identifier') report(n.property.name, 'member', n.property);
        return;
      case 'Property':
        if (n.computed) expr(n.key);
        else if (n.key.type === 'Identifier') report(n.key.name, 'key', n.key);
        return expr(n.value);
      case 'AssignmentExpression':
        if (n.left.type === 'Identifier') report(n.left.name, isLocal(n.left.name) ? 'local' : 'assign', n.left);
        else if (n.left.type === 'MemberExpression') expr(n.left);
        else pattern(n.left);
        return expr(n.right);
      case 'UpdateExpression':
        if (n.argument.type === 'Identifier') {
          report(n.argument.name, isLocal(n.argument.name) ? 'local' : 'assign', n.argument);
        } else expr(n.argument);
        return;
      case 'VariableDeclaration':
        for (const d of n.declarations) {
          pattern(d.id, n.kind === 'var' ? 'var' : 'let');
          if (d.init) expr(d.init);
        }
        return;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return enterFunc(n);
      case 'ClassDeclaration':
      case 'ClassExpression':
        if (n.id) declare(n.id.name, 'let');
        if (n.superClass) expr(n.superClass);
        for (const el of n.body.body) {
          if (el.computed) expr(el.key);
          if (el.value) expr(el.value);
        }
        return;
      case 'ExpressionStatement':
        return expr(n.expression);
      case 'BlockStatement':
        push(false);
        n.body.forEach(node);
        pop();
        return;
      case 'IfStatement':
        expr(n.test);
        node(n.consequent);
        if (n.alternate) node(n.alternate);
        return;
      case 'ForStatement':
        push(false);
        if (n.init) node(n.init);
        expr(n.test);
        expr(n.update);
        node(n.body);
        pop();
        return;
      case 'ForInStatement':
      case 'ForOfStatement':
        push(false);
        if (n.left.type === 'VariableDeclaration') node(n.left);
        else if (n.left.type === 'Identifier') report(n.left.name, isLocal(n.left.name) ? 'local' : 'assign', n.left);
        else pattern(n.left, 'let');
        expr(n.right);
        node(n.body);
        pop();
        return;
      case 'WhileStatement':
      case 'DoWhileStatement':
        expr(n.test);
        return node(n.body);
      case 'SwitchStatement':
        expr(n.discriminant);
        push(false);
        for (const c of n.cases) {
          if (c.test) expr(c.test);
          c.consequent.forEach(node);
        }
        pop();
        return;
      case 'TryStatement':
        node(n.block);
        if (n.handler) {
          push(false);
          if (n.handler.param) pattern(n.handler.param, 'let');
          node(n.handler.body);
          pop();
        }
        if (n.finalizer) node(n.finalizer);
        return;
      case 'LabeledStatement':
        return node(n.body);
      case 'ReturnStatement':
      case 'ThrowStatement':
        return expr(n.argument);
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'EmptyStatement':
      case 'DebuggerStatement':
      case 'MetaProperty':
      case 'Literal':
      case 'TemplateElement':
        return;
      case 'TemplateLiteral':
        return n.expressions.forEach(expr);
      case 'ArrayExpression':
        return n.elements.forEach(expr);
      case 'ObjectExpression':
        return n.properties.forEach(node);
      case 'SpreadElement':
      case 'AwaitExpression':
      case 'UnaryExpression':
      case 'YieldExpression':
        return expr(n.argument);
      case 'BinaryExpression':
      case 'LogicalExpression':
        expr(n.left);
        return expr(n.right);
      case 'ConditionalExpression':
        expr(n.test);
        expr(n.consequent);
        return expr(n.alternate);
      case 'SequenceExpression':
        return n.expressions.forEach(expr);
      case 'CallExpression':
      case 'NewExpression':
        expr(n.callee);
        return n.arguments.forEach(expr);
      case 'TaggedTemplateExpression':
        expr(n.tag);
        return expr(n.quasi);
      default:
        return children(n);
    }
  }

  function children(n) {
    for (const k of Object.keys(n)) {
      if (SKIP_KEYS.has(k)) continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => c && c.type && node(c));
      else if (v && v.type) node(v);
    }
  }

  function expr(n) {
    return node(n);
  }

  function pattern(n, kind) {
    if (!n) return;
    switch (n.type) {
      case 'Identifier':
        declare(n.name, kind);
        return report(n.name, 'decl', n);
      case 'ObjectPattern':
        for (const p of n.properties) {
          if (p.type === 'RestElement') pattern(p.argument, kind);
          else {
            if (p.computed) expr(p.key);
            pattern(p.value, kind);
          }
        }
        return;
      case 'ArrayPattern':
        for (const e of n.elements) if (e) pattern(e, kind);
        return;
      case 'AssignmentPattern':
        pattern(n.left, kind);
        return expr(n.right);
      case 'RestElement':
        return pattern(n.argument, kind);
      default:
        return expr(n);
    }
  }

  function enterFunc(n) {
    const isDecl = n.type === 'FunctionDeclaration' || (n.type === 'FunctionExpression' && n.id);
    if (isDecl && n.id) declare(n.id.name, 'var');
    push(true);
    for (const p of n.params) pattern(p, 'var');
    if (n.body.type === 'BlockStatement') n.body.body.forEach(node);
    else expr(n.body);
    pop();
  }

  rootNodes.forEach(node);
}

export function analyze(src) {
  const ast = parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  const found = findIife(ast);
  if (!found) throw new Error('没有找到外层 IIFE');
  const bodyStatements = found.fn.body.type === 'BlockStatement'
    ? found.fn.body.body
    : [{ type: 'ExpressionStatement', expression: found.fn.body }];
  const units = collectUnits(bodyStatements);
  const declared = new Set(units.flatMap((u) => u.declares));

  let prevEnd = 0;
  for (const unit of units) {
    const reads = new Set();
    const rawReads = new Set();
    const writes = new Set();
    walkScopes([unit.node], {
      onIdent(name, role) {
        if (role === 'read') {
          rawReads.add(name);
          if (declared.has(name)) reads.add(name);
        }
        if (role === 'assign') writes.add(name);
      },
    });
    unit.reads = [...reads].filter((n) => !unit.declares.includes(n));
    unit.rawReads = [...rawReads];
    unit.writes = [...writes].filter((n) => declared.has(n));
    unit.firstLine = unit.node.loc.start.line;
    unit.lastLine = unit.node.loc.end.line;
    unit.start = unit.node.start;
    unit.end = unit.node.end;
    unit.leading = src.slice(prevEnd, unit.start);
    prevEnd = unit.end;
  }
  const tail = src.slice(prevEnd);

  const writers = new Map();
  for (const u of units) {
    for (const w of u.writes) {
      if (!writers.has(w)) writers.set(w, new Set());
      writers.get(w).add(u.name);
    }
  }

  return {
    ast,
    iife: found,
    params: found.params.map((p) => (p.type === 'Identifier' ? p.name : '«pattern»')),
    units,
    declared,
    writers,
    tail,
  };
}
