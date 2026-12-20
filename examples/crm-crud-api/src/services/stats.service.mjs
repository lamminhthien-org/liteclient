export class StatsService {
  constructor(store) {
    this.store = store;
  }

  getSummary() {
    const dealsByStage = {};
    let totalPipelineValue = 0;
    let wonValue = 0;

    for (const deal of this.store.deals) {
      const stage = deal.stage || 'unknown';
      dealsByStage[stage] = (dealsByStage[stage] || 0) + 1;
      totalPipelineValue += Number(deal.value || 0);
      if (stage === 'closed-won') {
        wonValue += Number(deal.value || 0);
      }
    }

    const contactsByStage = {};
    for (const contact of this.store.contacts) {
      const stage = contact.stage || 'unknown';
      contactsByStage[stage] = (contactsByStage[stage] || 0) + 1;
    }

    const companiesByStatus = {};
    for (const company of this.store.companies) {
      const status = company.status || 'unknown';
      companiesByStatus[status] = (companiesByStatus[status] || 0) + 1;
    }

    return {
      counts: {
        companies: this.store.companies.length,
        contacts: this.store.contacts.length,
        deals: this.store.deals.length,
      },
      pipeline: {
        totalValue: totalPipelineValue,
        wonValue,
        currency: 'USD',
        dealsByStage,
      },
      contactsByStage,
      companiesByStatus,
      generatedAt: new Date().toISOString(),
    };
  }
}
