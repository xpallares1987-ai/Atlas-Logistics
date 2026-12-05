/**
 * @file motion.ts
 * @description Framer Motion stagger variants shared by the OCR Studio tab and its panels.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio/motion
 * @see ../OcrStudio.tsx
 */

import type { Variants } from "framer-motion";

export const containerVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.05 },
  },
};

export const itemVariants: Variants = {
  hidden: { opacity: 0, y: 15 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 300, damping: 24 },
  },
};
