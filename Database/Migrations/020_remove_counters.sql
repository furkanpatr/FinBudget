-- Remove only the obsolete aggregate objects. Never cascade into business records.
DROP FUNCTION IF EXISTS public.add_feature_usage(date,text,bigint);
DROP TABLE IF EXISTS public.feature_usage;
