import readline from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { MIN_ADMIN_PASSWORD_LENGTH, hashPassword } from './auth.mjs'

let password = process.argv[2]
if (!password) {
  const rl = readline.createInterface({ input: stdin, output: stdout })
  password = await rl.question('Enter admin password to hash: ')
  rl.close()
}

if (!password) {
  console.error('Error: password cannot be empty.')
  process.exit(1)
}

if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
  console.error(`Error: password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`)
  process.exit(1)
}

const hashed = hashPassword(password)
console.log('\nAdd this to .env (keep single quotes in Docker/shell environments so $ is not expanded):\n')
console.log(`ADMIN_PASSWORD_HASH='${hashed}'`)
console.log('\nOr paste the raw value in Vercel Environment Variables:\n')
console.log(`${hashed}\n`)
