-- Professional Tax Data for Major Indian States
-- Based on current PT rules as of 2026

-- Karnataka PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Karnataka', 0, 15000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Karnataka', 15001, 25000, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Karnataka', 25001, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Maharashtra PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Maharashtra', 0, 7500, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Maharashtra', 7501, 10000, 175, 2100, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Maharashtra', 10001, 999999999, 200, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- Tamil Nadu PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Tamil Nadu', 0, 21000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tamil Nadu', 21001, 30000, 135, 1620, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tamil Nadu', 30001, 45000, 165, 1980, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tamil Nadu', 45001, 60000, 195, 2340, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tamil Nadu', 60001, 75000, 225, 2700, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tamil Nadu', 75001, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- West Bengal PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'West Bengal', 0, 10000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'West Bengal', 10001, 15000, 110, 1320, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'West Bengal', 15001, 25000, 130, 1560, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'West Bengal', 25001, 40000, 150, 1800, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'West Bengal', 40001, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Andhra Pradesh PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Andhra Pradesh', 0, 15000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Andhra Pradesh', 15001, 20000, 150, 1800, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Andhra Pradesh', 20001, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Telangana PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Telangana', 0, 15000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Telangana', 15001, 20000, 150, 1800, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Telangana', 20001, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Gujarat PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Gujarat', 0, 5999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Gujarat', 6000, 8999, 80, 960, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Gujarat', 9000, 11999, 150, 1800, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Gujarat', 12000, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Madhya Pradesh PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Madhya Pradesh', 0, 15000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Madhya Pradesh', 15001, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- Assam PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Assam', 0, 10000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Assam', 10001, 15000, 150, 1800, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Assam', 15001, 25000, 180, 2160, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Assam', 25001, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- Chhattisgarh PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Chhattisgarh', 0, 12500, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Chhattisgarh', 12501, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- Jharkhand PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Jharkhand', 0, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Kerala PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Kerala', 0, 12000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Kerala', 12001, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Meghalaya PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Meghalaya', 0, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- Odisha PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Odisha', 0, 8333, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Odisha', 8334, 999999999, 200, 2400, '2024-04-01', NULL, true, NOW(), NOW());

-- Tripura PT Slabs
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Tripura', 0, 5000, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tripura', 5001, 7000, 50, 600, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tripura', 7001, 9000, 110, 1320, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tripura', 9001, 12500, 130, 1560, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Tripura', 12501, 999999999, 208.33, 2500, '2024-04-01', NULL, true, NOW(), NOW());

-- States with NO Professional Tax
-- Delhi, Haryana, Punjab, Rajasthan, Uttar Pradesh, Uttarakhand, Himachal Pradesh, Jammu & Kashmir, Chandigarh, Goa, Bihar, Puducherry, Sikkim, Nagaland, Manipur, Mizoram, Arunachal Pradesh
INSERT INTO professional_tax (id, state, "salaryFrom", "salaryTo", "monthlyTax", "annualTax", "effectiveFrom", "effectiveTo", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid(), 'Delhi', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Haryana', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Punjab', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Rajasthan', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Uttar Pradesh', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Uttarakhand', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Himachal Pradesh', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Jammu and Kashmir', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Chandigarh', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Goa', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Bihar', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Puducherry', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Sikkim', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Nagaland', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Manipur', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Mizoram', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Arunachal Pradesh', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW()),
  (gen_random_uuid(), 'Ladakh', 0, 999999999, 0, 0, '2024-04-01', NULL, true, NOW(), NOW());
