-- Add RECOGNITION to the social PostType enum so recognitions shared to the
-- internal social feed are typed distinctly.
ALTER TYPE "PostType" ADD VALUE IF NOT EXISTS 'RECOGNITION';
