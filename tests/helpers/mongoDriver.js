import { pack, unpack } from '../../lib/platform/firestoreCodec.cjs'

const clone = value => unpack(pack(value))
const get = (value, path) => path.split('.').reduce((item, key) => item?.[key], value)
/** Isolated contract double; never connects to Atlas. Serializes transaction
 * callbacks to model atomic conflict/rollback outcomes, not wire protocol. */
export function memoryMongoDriver() {
  const banks = new Map(), bank = name => { if (!banks.has(name)) banks.set(name, new Map()); return banks.get(name) }
  let pending = 0, highest = 0, transactions = Promise.resolve()
  const db = { collection(name) { return {
    async findOne(filter) { pending++; highest = Math.max(highest, pending); await Promise.resolve(); const result = [...bank(name).values()].find(doc => matches(doc, filter)); pending--; return result ? clone(result) : null },
    find(filter) {
      let limit = Infinity, order = []
      const cursor = {
        sort(fields) { order = Object.entries(fields); return cursor },
        limit(value) { limit = value; return cursor },
        async toArray() {
          const rows = [...bank(name).values()].filter(doc => matches(doc, filter))
          return rows.sort((left, right) => {
            for (const [field, direction] of order) {
              const a = get(left, field), b = get(right, field)
              if (a < b) return -direction
              if (a > b) return direction
            }
            return 0
          }).slice(0, limit).map(clone)
        },
      }
      return cursor
    },
    async countDocuments(filter, options = {}) { const count = [...bank(name).values()].filter(doc => matches(doc, filter)).length; return options.limit ? Math.min(count, options.limit) : count },
    async bulkWrite(operations) { for (const operation of operations) {
      if (operation.replaceOne) bank(name).set(operation.replaceOne.replacement._id, clone(operation.replaceOne.replacement))
      else if (operation.insertOne) { const doc = operation.insertOne.document; if (bank(name).has(doc._id)) throw Object.assign(new Error('duplicate'), { code: 11000 }); bank(name).set(doc._id, clone(doc)) }
      else for (const [key, doc] of bank(name)) if (matches(doc, operation.deleteOne.filter)) bank(name).delete(key)
    } },
  } } }
  const client = { startSession: () => ({ async withTransaction(callback, options) {
    if (options.readConcern?.level !== 'snapshot' || options.writeConcern?.w !== 'majority') throw new Error('Atomic transaction configuration required')
    const run = transactions.then(async () => {
      const backup = new Map([...banks].map(([name, docs]) => [name, new Map([...docs].map(([key, doc]) => [key, clone(doc)]))]))
      try { return await callback() } catch (error) { banks.clear(); for (const [name, docs] of backup) banks.set(name, docs); throw error }
    })
    transactions = run.catch(() => {})
    return run
  }, endSession: async () => {} }) }
  return { db, client, bank, highest: () => highest }
}

const equal = (a, b) => JSON.stringify(pack(a)) === JSON.stringify(pack(b))
export function matches(document, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return condition.every(item => matches(document, item))
    if (key === '$or') return condition.some(item => matches(document, item))
    if (key === '$expr') {
      if (condition.$ne) return !equal(get(document, condition.$ne[0].slice(1)), condition.$ne[1].$literal)
      if (condition.$gt || condition.$lt) {
        const operator = condition.$gt ? '$gt' : '$lt', args = condition[operator], value = get(document, args[0].slice(1)), expected = args[1].$literal
        if (expected === null) return operator === '$gt' && value !== null && value !== undefined
        return operator === '$gt' ? value > expected : value < expected
      }
      const args = condition.$not[0].$in
      return !args[1].$literal.some(value => equal(get(document, args[0].slice(1)), value))
    }
    const value = get(document, key)
    if (!condition || typeof condition !== 'object' || condition instanceof Date || Array.isArray(condition)) return equal(value, condition)
    return Object.entries(condition).every(([op, expected]) => {
      const member = target => equal(value, target) || Array.isArray(value) && value.some(child => equal(child, target))
      if (op === '$exists') return (value !== undefined) === expected
      if (op === '$type') return expected === 'array' && Array.isArray(value)
      if (op === '$not') return expected.$type === 'array' && !Array.isArray(value)
      if (op === '$eq') return member(expected)
      if (op === '$ne') return !member(expected)
      if (op === '$in') return expected.some(member)
      if (op === '$nin') return !expected.some(member)
      if (op === '$lt') return value < expected
      if (op === '$lte') return value <= expected
      if (op === '$gt') return value > expected
      if (op === '$gte') return value >= expected
      throw new Error(`Unsupported mock operator ${op}`)
    })
  })
}
