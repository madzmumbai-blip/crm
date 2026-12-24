import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  LeadRecord,
  TaskRecord,
  UserRecord,
} from '../types/crm';

export const DEMO_STORAGE_KEY = 'meridian_crm_demo_v1';

export interface DemoDatabase {
  users: UserRecord[];
  companies: CompanyRecord[];
  leads: LeadRecord[];
  contacts: ContactRecord[];
  deals: DealRecord[];
  tasks: TaskRecord[];
  activities: ActivityRecord[];
}

export const DEMO_USER: UserRecord = {
  id: 'usr_demo_admin',
  ownerId: 'usr_demo_admin',
  email: 'demo@meridian.example',
  name: 'Aarav Mehta',
  role: 'Admin',
  approved: true,
  title: 'VP Sales (Demo)',
  activated: true,
  createdAt: '2026-01-10T04:30:00.000Z',
  updatedAt: '2026-01-10T04:30:00.000Z',
};

function daysAgoIso(days: number, hourIST = 11, minuteIST = 0): string {
  const d = new Date(Date.now() - days * 86400000);
  const istDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const hh = String(hourIST).padStart(2, '0');
  const mm = String(minuteIST).padStart(2, '0');
  return new Date(`${istDate}T${hh}:${mm}:00.000+05:30`).toISOString();
}

function dayOffsetDateOnly(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function createSeedDemoData(): DemoDatabase {
  const users: UserRecord[] = [
    DEMO_USER,
    {
      id: 'usr_demo_mgr',
      ownerId: DEMO_USER.id,
      email: 'ananya.demo@meridian.example',
      name: 'Ananya Nair',
      role: 'Manager',
      approved: true,
      title: 'Regional Manager',
      activated: true,
      createdAt: daysAgoIso(180),
      updatedAt: daysAgoIso(90),
    },
    {
      id: 'usr_demo_sales1',
      ownerId: DEMO_USER.id,
      email: 'rohan.demo@meridian.example',
      name: 'Rohan Kapoor',
      role: 'Sales',
      approved: true,
      title: 'Account Executive',
      activated: true,
      createdAt: daysAgoIso(160),
      updatedAt: daysAgoIso(60),
    },
  ];

  const companies: CompanyRecord[] = [
    {
      id: 'cmp_demo_1',
      ownerId: 'usr_demo_admin',
      name: 'Kaveri Logistics Pvt Ltd',
      industry: 'Supply Chain & Logistics',
      employees: 480,
      annualRevenue: 620000000,
      tier: 'Enterprise',
      location: 'Bengaluru, KA',
      website: 'https://kaverilogistics.example',
      createdAt: daysAgoIso(115),
      updatedAt: daysAgoIso(4),
    },
    {
      id: 'cmp_demo_2',
      ownerId: 'usr_demo_mgr',
      name: 'Sahyadri FinTech Systems',
      industry: 'Financial Services',
      employees: 210,
      annualRevenue: 280000000,
      tier: 'Mid-Market',
      location: 'Pune, MH',
      website: 'https://sahyadrifintech.example',
      createdAt: daysAgoIso(95),
      updatedAt: daysAgoIso(6),
    },
    {
      id: 'cmp_demo_3',
      ownerId: 'usr_demo_sales1',
      name: 'Deccan Solar Technologies',
      industry: 'Clean Energy',
      employees: 320,
      annualRevenue: 410000000,
      tier: 'Enterprise',
      location: 'Hyderabad, TS',
      website: 'https://deccansolar.example',
      createdAt: daysAgoIso(78),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'cmp_demo_4',
      ownerId: 'usr_demo_admin',
      name: 'Vindhya Retail Cloud',
      industry: 'E-Commerce & Retail',
      employees: 95,
      annualRevenue: 115000000,
      tier: 'Growth',
      location: 'Mumbai, MH',
      website: 'https://vindhyaretail.example',
      createdAt: daysAgoIso(52),
      updatedAt: daysAgoIso(5),
    },
    {
      id: 'cmp_demo_5',
      ownerId: 'usr_demo_sales1',
      name: 'Nilgiri MedLabs',
      industry: 'Healthcare',
      employees: 145,
      annualRevenue: 195000000,
      tier: 'Mid-Market',
      location: 'Chennai, TN',
      website: 'https://nilgirimedlabs.example',
      createdAt: daysAgoIso(34),
      updatedAt: daysAgoIso(1),
    },
    {
      id: 'cmp_demo_6',
      ownerId: 'usr_demo_mgr',
      name: 'Aravalli Textiles Group',
      industry: 'Manufacturing',
      employees: 640,
      annualRevenue: 850000000,
      tier: 'Enterprise',
      location: 'Ahmedabad, GJ',
      website: 'https://aravallitextiles.example',
      createdAt: daysAgoIso(18),
      updatedAt: daysAgoIso(3),
    },
  ];

  const contacts: ContactRecord[] = [
    {
      id: 'cnt_demo_1',
      ownerId: 'usr_demo_admin',
      name: 'Priya Deshmukh',
      email: 'priya.d@example.com',
      phone: '+91 90000 10101',
      role: 'Head of Operations',
      location: 'Bengaluru, KA',
      companyId: 'cmp_demo_1',
      companyName: 'Kaveri Logistics Pvt Ltd',
      source: 'Inbound Web',
      status: 'Qualified',
      createdAt: daysAgoIso(112),
      updatedAt: daysAgoIso(4),
    },
    {
      id: 'cnt_demo_2',
      ownerId: 'usr_demo_mgr',
      name: 'Vikram Joshi',
      email: 'vikram.j@example.com',
      phone: '+91 90000 10102',
      role: 'Chief Technology Officer',
      location: 'Pune, MH',
      companyId: 'cmp_demo_2',
      companyName: 'Sahyadri FinTech Systems',
      source: 'Partner Referral',
      status: 'Qualified',
      createdAt: daysAgoIso(90),
      updatedAt: daysAgoIso(6),
    },
    {
      id: 'cnt_demo_3',
      ownerId: 'usr_demo_sales1',
      name: 'Kavita Rao',
      email: 'kavita.r@example.com',
      phone: '+91 90000 10103',
      role: 'VP Procurement',
      location: 'Hyderabad, TS',
      companyId: 'cmp_demo_3',
      companyName: 'Deccan Solar Technologies',
      source: 'Events & Webinars',
      status: 'Qualified',
      createdAt: daysAgoIso(74),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'cnt_demo_4',
      ownerId: 'usr_demo_admin',
      name: 'Siddharth Verma',
      email: 'siddharth.v@example.com',
      phone: '+91 90000 10104',
      role: 'Director of Growth',
      location: 'Mumbai, MH',
      companyId: 'cmp_demo_4',
      companyName: 'Vindhya Retail Cloud',
      source: 'Outbound SDR',
      status: 'Contacted',
      createdAt: daysAgoIso(48),
      updatedAt: daysAgoIso(5),
    },
    {
      id: 'cnt_demo_5',
      ownerId: 'usr_demo_sales1',
      name: 'Dr. Meera Subramanian',
      email: 'meera.s@example.com',
      phone: '+91 90000 10105',
      role: 'Operations Director',
      location: 'Chennai, TN',
      companyId: 'cmp_demo_5',
      companyName: 'Nilgiri MedLabs',
      source: 'Inbound Web',
      status: 'Qualified',
      createdAt: daysAgoIso(30),
      updatedAt: daysAgoIso(1),
    },
    {
      id: 'cnt_demo_6',
      ownerId: 'usr_demo_mgr',
      name: 'Harshvardhan Patel',
      email: 'harsh.p@example.com',
      phone: '+91 90000 10106',
      role: 'Managing Director',
      location: 'Ahmedabad, GJ',
      companyId: 'cmp_demo_6',
      companyName: 'Aravalli Textiles Group',
      source: 'Partner Referral',
      status: 'Qualified',
      createdAt: daysAgoIso(16),
      updatedAt: daysAgoIso(3),
    },
  ];

  const leads: LeadRecord[] = [
    {
      id: 'lead_demo_1',
      ownerId: 'usr_demo_admin',
      name: 'Priya Deshmukh',
      company: 'Kaveri Logistics Pvt Ltd',
      phone: '+91 90000 10101',
      email: 'priya.d@example.com',
      source: 'Inbound Web',
      status: 'Qualified',
      value: 1450000,
      notes: 'Requested fleet analytics rollout across 3 south-zone hubs.',
      location: 'Bengaluru, KA',
      role: 'Head of Operations',
      companyId: 'cmp_demo_1',
      convertedAt: daysAgoIso(108),
      convertedContactId: 'cnt_demo_1',
      createdAt: daysAgoIso(114),
      updatedAt: daysAgoIso(108),
    },
    {
      id: 'lead_demo_2',
      ownerId: 'usr_demo_mgr',
      name: 'Vikram Joshi',
      company: 'Sahyadri FinTech Systems',
      phone: '+91 90000 10102',
      email: 'vikram.j@example.com',
      source: 'Partner Referral',
      status: 'Qualified',
      value: 980000,
      notes: 'Referred by cloud advisory partner; security review scheduled.',
      location: 'Pune, MH',
      role: 'Chief Technology Officer',
      companyId: 'cmp_demo_2',
      convertedAt: daysAgoIso(86),
      convertedContactId: 'cnt_demo_2',
      createdAt: daysAgoIso(92),
      updatedAt: daysAgoIso(86),
    },
    {
      id: 'lead_demo_3',
      ownerId: 'usr_demo_sales1',
      name: 'Kavita Rao',
      company: 'Deccan Solar Technologies',
      phone: '+91 90000 10103',
      email: 'kavita.r@example.com',
      source: 'Events & Webinars',
      status: 'Qualified',
      value: 1850000,
      notes: 'Met at Hyderabad CleanTech Summit. Interested in multi-site CRM.',
      location: 'Hyderabad, TS',
      role: 'VP Procurement',
      companyId: 'cmp_demo_3',
      convertedAt: daysAgoIso(70),
      convertedContactId: 'cnt_demo_3',
      createdAt: daysAgoIso(76),
      updatedAt: daysAgoIso(70),
    },
    {
      id: 'lead_demo_4',
      ownerId: 'usr_demo_admin',
      name: 'Neha Kulkarni',
      company: 'Malabar Spice Exports',
      phone: '+91 90000 20201',
      email: 'neha.k@example.com',
      source: 'Inbound Web',
      status: 'New',
      value: 640000,
      notes: 'Submitted demo inquiry for export sales team (18 seats).',
      location: 'Kochi, KL',
      role: 'Sales Manager',
      createdAt: daysAgoIso(5),
      updatedAt: daysAgoIso(5),
    },
    {
      id: 'lead_demo_5',
      ownerId: 'usr_demo_sales1',
      name: 'Arjun Sengupta',
      company: 'Hooghly Precision Tools',
      phone: '+91 90000 20202',
      email: 'arjun.s@example.com',
      source: 'Outbound SDR',
      status: 'Contacted',
      value: 720000,
      notes: 'Introductory call completed; waiting on ERP integration requirements.',
      location: 'Kolkata, WB',
      role: 'Plant Head',
      createdAt: daysAgoIso(11),
      updatedAt: daysAgoIso(4),
    },
    {
      id: 'lead_demo_6',
      ownerId: 'usr_demo_mgr',
      name: 'Divya Bansal',
      company: 'Yamuna EduTech',
      phone: '+91 90000 20203',
      email: 'divya.b@example.com',
      source: 'Events & Webinars',
      status: 'Qualified',
      value: 540000,
      notes: 'High-intent webinar attendee; ready to evaluate pricing proposal.',
      location: 'Noida, UP',
      role: 'Head of Partnerships',
      createdAt: daysAgoIso(14),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'lead_demo_7',
      ownerId: 'usr_demo_admin',
      name: 'Karan Malhotra',
      company: 'Sutlej Hospitality',
      phone: '+91 90000 20204',
      email: 'karan.m@example.com',
      source: 'Outbound SDR',
      status: 'Unqualified',
      value: 180000,
      notes: 'Budget frozen until next financial year.',
      location: 'Chandigarh, PB',
      role: 'IT Lead',
      createdAt: daysAgoIso(24),
      updatedAt: daysAgoIso(19),
    },
    {
      id: 'lead_demo_8',
      ownerId: 'usr_demo_sales1',
      name: 'Sneha Reddy',
      company: 'Coromandel AgriTech',
      phone: '+91 90000 20205',
      email: 'sneha.r@example.com',
      source: 'Partner Referral',
      status: 'Contacted',
      value: 890000,
      notes: 'Follow-up scheduled with regional distributor leadership.',
      location: 'Vijayawada, AP',
      role: 'Business Head',
      createdAt: daysAgoIso(8),
      updatedAt: daysAgoIso(3),
    },
    {
      id: 'lead_demo_9',
      ownerId: 'usr_demo_admin',
      name: 'Manish Tiwari',
      company: 'Narmada InfraCorp',
      phone: '+91 90000 20206',
      email: 'manish.t@example.com',
      source: 'Inbound Web',
      status: 'New',
      value: 1120000,
      notes: 'Interested in quarterly pipeline forecasting dashboard.',
      location: 'Indore, MP',
      role: 'Commercial Director',
      createdAt: daysAgoIso(2),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'lead_demo_10',
      ownerId: 'usr_demo_mgr',
      name: 'Pooja Bhatia',
      company: 'Indus Cloud Advisory',
      phone: '+91 90000 20207',
      email: 'pooja.b@example.com',
      source: 'Partner Referral',
      status: 'Qualified',
      value: 760000,
      notes: 'Looking to standardize deal reviews across 4 regional pods.',
      location: 'Gurugram, HR',
      role: 'VP Client Success',
      createdAt: daysAgoIso(19),
      updatedAt: daysAgoIso(7),
    },
  ];

  const deals: DealRecord[] = [
    {
      id: 'deal_demo_1',
      ownerId: 'usr_demo_admin',
      title: 'Kaveri Fleet Analytics Expansion',
      companyId: 'cmp_demo_1',
      companyName: 'Kaveri Logistics Pvt Ltd',
      contactId: 'cnt_demo_1',
      value: 1450000,
      stage: 'Won',
      closeDate: dayOffsetDateOnly(-35),
      createdAt: daysAgoIso(108),
      updatedAt: daysAgoIso(35),
    },
    {
      id: 'deal_demo_2',
      ownerId: 'usr_demo_mgr',
      title: 'Sahyadri Core CRM Rollout',
      companyId: 'cmp_demo_2',
      companyName: 'Sahyadri FinTech Systems',
      contactId: 'cnt_demo_2',
      value: 980000,
      stage: 'Won',
      closeDate: dayOffsetDateOnly(-12),
      createdAt: daysAgoIso(86),
      updatedAt: daysAgoIso(12),
    },
    {
      id: 'deal_demo_3',
      ownerId: 'usr_demo_sales1',
      title: 'Deccan Multi-Site Pipeline Suite',
      companyId: 'cmp_demo_3',
      companyName: 'Deccan Solar Technologies',
      contactId: 'cnt_demo_3',
      value: 1850000,
      stage: 'Negotiation',
      closeDate: dayOffsetDateOnly(10),
      createdAt: daysAgoIso(68),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'deal_demo_4',
      ownerId: 'usr_demo_admin',
      title: 'Vindhya Retail Inside Sales Desk',
      companyId: 'cmp_demo_4',
      companyName: 'Vindhya Retail Cloud',
      contactId: 'cnt_demo_4',
      value: 620000,
      stage: 'Proposal',
      closeDate: dayOffsetDateOnly(18),
      createdAt: daysAgoIso(40),
      updatedAt: daysAgoIso(5),
    },
    {
      id: 'deal_demo_5',
      ownerId: 'usr_demo_sales1',
      title: 'Nilgiri Diagnostic Lab CRM',
      companyId: 'cmp_demo_5',
      companyName: 'Nilgiri MedLabs',
      contactId: 'cnt_demo_5',
      value: 840000,
      stage: 'Qualified',
      closeDate: dayOffsetDateOnly(28),
      createdAt: daysAgoIso(26),
      updatedAt: daysAgoIso(1),
    },
    {
      id: 'deal_demo_6',
      ownerId: 'usr_demo_mgr',
      title: 'Aravalli Dealer Network Platform',
      companyId: 'cmp_demo_6',
      companyName: 'Aravalli Textiles Group',
      contactId: 'cnt_demo_6',
      value: 2250000,
      stage: 'Proposal',
      closeDate: dayOffsetDateOnly(22),
      createdAt: daysAgoIso(16),
      updatedAt: daysAgoIso(3),
    },
    {
      id: 'deal_demo_7',
      ownerId: 'usr_demo_admin',
      title: 'Vindhya Store Ops Add-on',
      companyId: 'cmp_demo_4',
      companyName: 'Vindhya Retail Cloud',
      contactId: 'cnt_demo_4',
      value: 410000,
      stage: 'New',
      closeDate: dayOffsetDateOnly(40),
      createdAt: daysAgoIso(9),
      updatedAt: daysAgoIso(4),
    },
    {
      id: 'deal_demo_8',
      ownerId: 'usr_demo_sales1',
      title: 'Sahyadri Compliance Automation',
      companyId: 'cmp_demo_2',
      companyName: 'Sahyadri FinTech Systems',
      contactId: 'cnt_demo_2',
      value: 520000,
      stage: 'Lost',
      closeDate: dayOffsetDateOnly(-20),
      createdAt: daysAgoIso(65),
      updatedAt: daysAgoIso(20),
    },
    {
      id: 'deal_demo_9',
      ownerId: 'usr_demo_admin',
      title: 'Kaveri Annual Renewal + Support',
      companyId: 'cmp_demo_1',
      companyName: 'Kaveri Logistics Pvt Ltd',
      contactId: 'cnt_demo_1',
      value: 740000,
      stage: 'Won',
      closeDate: dayOffsetDateOnly(-65),
      createdAt: daysAgoIso(110),
      updatedAt: daysAgoIso(65),
    },
  ];

  const tasks: TaskRecord[] = [
    {
      id: 'tsk_demo_1',
      ownerId: 'usr_demo_admin',
      title: 'Send revised pricing sheet to Deccan Solar',
      dueAt: daysAgoIso(0, 15, 30),
      status: 'open',
      relatedType: 'deal',
      relatedId: 'deal_demo_3',
      relatedLabel: 'Deccan Multi-Site Pipeline Suite',
      createdAt: daysAgoIso(3),
      updatedAt: daysAgoIso(1),
    },
    {
      id: 'tsk_demo_2',
      ownerId: 'usr_demo_admin',
      title: 'Discovery call with Neha Kulkarni',
      dueAt: daysAgoIso(0, 17, 0),
      status: 'open',
      relatedType: 'lead',
      relatedId: 'lead_demo_4',
      relatedLabel: 'Neha Kulkarni',
      createdAt: daysAgoIso(2),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'tsk_demo_3',
      ownerId: 'usr_demo_mgr',
      title: 'Prepare Aravalli executive deck',
      dueAt: daysAgoIso(-2, 11, 0),
      status: 'open',
      relatedType: 'deal',
      relatedId: 'deal_demo_6',
      relatedLabel: 'Aravalli Dealer Network Platform',
      createdAt: daysAgoIso(4),
      updatedAt: daysAgoIso(4),
    },
    {
      id: 'tsk_demo_4',
      ownerId: 'usr_demo_sales1',
      title: 'Share sample Excel report with Nilgiri MedLabs',
      dueAt: daysAgoIso(-1, 14, 0),
      status: 'open',
      relatedType: 'contact',
      relatedId: 'cnt_demo_5',
      relatedLabel: 'Dr. Meera Subramanian',
      createdAt: daysAgoIso(5),
      updatedAt: daysAgoIso(1),
    },
    {
      id: 'tsk_demo_5',
      ownerId: 'usr_demo_admin',
      title: 'Complete Sahyadri onboarding handoff',
      dueAt: daysAgoIso(6, 12, 0),
      status: 'completed',
      relatedType: 'company',
      relatedId: 'cmp_demo_2',
      relatedLabel: 'Sahyadri FinTech Systems',
      createdAt: daysAgoIso(12),
      updatedAt: daysAgoIso(6),
    },
  ];

  const activities: ActivityRecord[] = [
    {
      id: 'act_demo_1',
      ownerId: 'usr_demo_admin',
      type: 'stage_change',
      title: 'Lead converted (Contacted → Qualified)',
      body: 'Company: Kaveri Logistics Pvt Ltd (created) · Contact: Priya Deshmukh (created) · Deal: Kaveri Fleet Analytics Expansion — ₹14,50,000 (created)',
      relatedType: 'lead',
      relatedId: 'lead_demo_1',
      relatedLabel: 'Priya Deshmukh',
      occurredAt: daysAgoIso(108),
      createdAt: daysAgoIso(108),
      updatedAt: daysAgoIso(108),
    },
    {
      id: 'act_demo_2',
      ownerId: 'usr_demo_mgr',
      type: 'stage_change',
      title: 'Lead converted (Contacted → Qualified)',
      body: 'Company: Sahyadri FinTech Systems (created) · Contact: Vikram Joshi (created) · Deal: Sahyadri Core CRM Rollout — ₹9,80,000 (created)',
      relatedType: 'lead',
      relatedId: 'lead_demo_2',
      relatedLabel: 'Vikram Joshi',
      occurredAt: daysAgoIso(86),
      createdAt: daysAgoIso(86),
      updatedAt: daysAgoIso(86),
    },
    {
      id: 'act_demo_3',
      ownerId: 'usr_demo_sales1',
      type: 'stage_change',
      title: 'Lead converted (New → Qualified)',
      body: 'Company: Deccan Solar Technologies (created) · Contact: Kavita Rao (created) · Deal: Deccan Multi-Site Pipeline Suite — ₹18,50,000 (created)',
      relatedType: 'lead',
      relatedId: 'lead_demo_3',
      relatedLabel: 'Kavita Rao',
      occurredAt: daysAgoIso(70),
      createdAt: daysAgoIso(70),
      updatedAt: daysAgoIso(70),
    },
    {
      id: 'act_demo_4',
      ownerId: 'usr_demo_admin',
      type: 'meeting',
      title: 'Executive alignment meeting',
      body: 'Reviewed SLA terms and phased onboarding schedule for Q1 launch.',
      relatedType: 'contact',
      relatedId: 'cnt_demo_1',
      relatedLabel: 'Priya Deshmukh',
      occurredAt: daysAgoIso(14),
      createdAt: daysAgoIso(14),
      updatedAt: daysAgoIso(14),
    },
    {
      id: 'act_demo_5',
      ownerId: 'usr_demo_sales1',
      type: 'call',
      title: 'Commercial negotiation call',
      body: 'Confirmed 2-year billing option with annual INR invoicing.',
      relatedType: 'deal',
      relatedId: 'deal_demo_3',
      relatedLabel: 'Deccan Multi-Site Pipeline Suite',
      occurredAt: daysAgoIso(2),
      createdAt: daysAgoIso(2),
      updatedAt: daysAgoIso(2),
    },
    {
      id: 'act_demo_6',
      ownerId: 'usr_demo_mgr',
      type: 'email',
      title: 'Proposal deck shared',
      body: 'Sent architecture overview and role-based dashboard walkthrough link.',
      relatedType: 'deal',
      relatedId: 'deal_demo_6',
      relatedLabel: 'Aravalli Dealer Network Platform',
      occurredAt: daysAgoIso(3),
      createdAt: daysAgoIso(3),
      updatedAt: daysAgoIso(3),
    },
    {
      id: 'act_demo_7',
      ownerId: 'usr_demo_sales1',
      type: 'note',
      title: 'Lab rollout feedback',
      body: 'Team liked the INR pipeline reporting and Excel export formatting.',
      relatedType: 'contact',
      relatedId: 'cnt_demo_5',
      relatedLabel: 'Dr. Meera Subramanian',
      occurredAt: daysAgoIso(1),
      createdAt: daysAgoIso(1),
      updatedAt: daysAgoIso(1),
    },
  ];

  return { users, companies, leads, contacts, deals, tasks, activities };
}

let memoryFallbackDb: DemoDatabase | null = null;

function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadDemoDb(): DemoDatabase {
  if (!canUseLocalStorage()) {
    if (!memoryFallbackDb) memoryFallbackDb = createSeedDemoData();
    return memoryFallbackDb;
  }
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const seed = createSeedDemoData();
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<DemoDatabase>;
    const seed = createSeedDemoData();
    return {
      users: Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : seed.users,
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      deals: Array.isArray(parsed.deals) ? parsed.deals : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    };
  } catch {
    const seed = createSeedDemoData();
    saveDemoDb(seed);
    return seed;
  }
}

export function saveDemoDb(db: DemoDatabase): void {
  if (!canUseLocalStorage()) {
    memoryFallbackDb = db;
    return;
  }
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore storage quota errors in restricted private browsing modes
    memoryFallbackDb = db;
  }
}

export function resetDemoData(): DemoDatabase {
  const seed = createSeedDemoData();
  saveDemoDb(seed);
  return seed;
}
