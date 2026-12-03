export const PUBLISHER = 'U.S. Securities and Exchange Commission, Investor.gov'

export const SOURCES = [
  { id: 'S1', title: 'Asset Allocation and Diversification', url: 'https://www.investor.gov/introduction-investing/getting-started/asset-allocation', publisher: PUBLISHER },
  { id: 'S2', title: 'What is Risk?', url: 'https://www.investor.gov/introduction-investing/investing-basics/what-risk', publisher: PUBLISHER },
  { id: 'S3', title: 'Understanding Fees', url: 'https://www.investor.gov/introduction-investing/getting-started/understanding-fees', publisher: PUBLISHER },
  { id: 'S4', title: 'Five Questions to Ask Before You Invest', url: 'https://www.investor.gov/introduction-investing/getting-started/five-questions-ask-you-invest', publisher: PUBLISHER },
  { id: 'S5', title: 'Save and Invest', url: 'https://www.investor.gov/introduction-investing/investing-basics/save-and-invest', publisher: PUBLISHER },
  { id: 'S6', title: 'Mutual Funds', url: 'https://www.investor.gov/introduction-investing/investing-basics/investment-products/mutual-funds-and-exchange-traded-funds-etfs/mutual-funds', publisher: PUBLISHER },
  { id: 'S7', title: 'Bonds', url: 'https://www.investor.gov/introduction-investing/investing-basics/investment-products/bonds-or-fixed-income-products/bonds', publisher: PUBLISHER },
] as const

export type SourceId = (typeof SOURCES)[number]['id']
export const sourceById = (id: string) => SOURCES.find((source) => source.id === id)
