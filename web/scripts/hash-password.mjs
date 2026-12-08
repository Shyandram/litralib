import { hashPassword } from "../src/auth.mjs";

const password = process.argv[2] ?? "";
try {
  console.log(hashPassword(password));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

