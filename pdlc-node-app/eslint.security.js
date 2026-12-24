import { fixupConfigRules } from '@eslint/compat'
import security from 'eslint-plugin-security'
export default fixupConfigRules(security.configs.recommended)
