import { z } from 'zod'
export const QuestionSchema = z.string().trim().min(1).max(300)
