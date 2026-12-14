import type { Paper, Shop } from './domain'

export const originalLogo = '/logo/vm-logo.png'
export const suppliedBillHeader = '/logo/header-a5.png'
export const alternateHeaders: Record<Paper, string> = {
  '58mm': '/logo/header-80mm.png',
  '80mm': '/logo/header-80mm.png',
  A5: suppliedBillHeader,
  A4: '/logo/header-a4.png',
}

export const defaultShop: Shop = {
  id: '', name: 'Vedha Mobiles', address: 'No.586, A.K.T. Nagar, Vellingapattarai, Orikkai, Kanchipuram-2',
  phone: '9789590624', gstin: '33CWAPD1560N1ZQ', email: '', state: 'Tamil Nadu',
  paper: 'A5', allow_no_tax: false, invoice_prefix: 'VM', footer: 'Thank you for visiting Vedha Mobiles!',
  print_artwork: true, use_paper_artwork: false, logo_path: null,
}

export const paperLayout: Record<Paper, { width: number; height: number; margin: number }> = {
  '58mm': { width: 58, height: 180, margin: 3 },
  '80mm': { width: 80, height: 210, margin: 4 },
  A5: { width: 148, height: 210, margin: 8 },
  A4: { width: 210, height: 297, margin: 10 },
}

export const billHeader = (shop: Shop, paper: Paper) => shop.use_paper_artwork ? alternateHeaders[paper] : suppliedBillHeader

