import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/http.mjs';

export class DealsService {
  constructor(store) {
    this.store = store;
  }

  list(filters = {}) {
    const q = (filters.q || '').trim().toLowerCase();
    const stage = (filters.stage || '').trim().toLowerCase();
    const contactId = (filters.contactId || '').trim();
    const companyId = (filters.companyId || '').trim();
    const minValue = filters.minValue !== undefined && filters.minValue !== '' ? Number(filters.minValue) : null;
    const maxValue = filters.maxValue !== undefined && filters.maxValue !== '' ? Number(filters.maxValue) : null;

    return this.store.deals.filter((deal) => {
      if (q) {
        const matches = [deal.title, deal.stage, deal.currency]
          .some((field) => String(field || '').toLowerCase().includes(q));
        if (!matches) return false;
      }
      if (stage && String(deal.stage || '').toLowerCase() !== stage) {
        return false;
      }
      if (contactId && deal.contactId !== contactId) {
        return false;
      }
      if (companyId && deal.companyId !== companyId) {
        return false;
      }
      if (minValue !== null && !Number.isNaN(minValue) && deal.value < minValue) {
        return false;
      }
      if (maxValue !== null && !Number.isNaN(maxValue) && deal.value > maxValue) {
        return false;
      }
      return true;
    });
  }

  getById(id) {
    const deal = this.store.deals.find((d) => d.id === id);
    if (!deal) {
      throw new HttpError(404, 'Deal not found', { id });
    }
    return deal;
  }

  create(body) {
    if (!body.title || !String(body.title).trim()) {
      throw new HttpError(400, 'Field "title" is required');
    }
    const now = new Date().toISOString();
    const deal = {
      id: `dl-${randomUUID().slice(0, 8)}`,
      title: String(body.title).trim(),
      value: Number(body.value ?? 0),
      currency: body.currency ? String(body.currency).trim().toUpperCase() : 'USD',
      stage: body.stage ? String(body.stage).trim() : 'discovery',
      probability: body.probability !== undefined ? Number(body.probability) : 25,
      companyId: body.companyId ? String(body.companyId).trim() : null,
      contactId: body.contactId ? String(body.contactId).trim() : null,
      closeDate: body.closeDate ? String(body.closeDate).trim() : null,
      createdAt: now,
      updatedAt: now,
    };
    this.store.deals.push(deal);
    return deal;
  }

  replace(id, body) {
    const index = this.store.deals.findIndex((d) => d.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Deal not found', { id });
    }
    if (!body.title || !String(body.title).trim()) {
      throw new HttpError(400, 'Field "title" is required for PUT');
    }
    const current = this.store.deals[index];
    const replaced = {
      id: current.id,
      title: String(body.title).trim(),
      value: Number(body.value ?? 0),
      currency: body.currency ? String(body.currency).trim().toUpperCase() : 'USD',
      stage: body.stage ? String(body.stage).trim() : 'discovery',
      probability: body.probability !== undefined ? Number(body.probability) : 25,
      companyId: body.companyId ? String(body.companyId).trim() : null,
      contactId: body.contactId ? String(body.contactId).trim() : null,
      closeDate: body.closeDate ? String(body.closeDate).trim() : null,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.store.deals[index] = replaced;
    return replaced;
  }

  patch(id, body) {
    const index = this.store.deals.findIndex((d) => d.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Deal not found', { id });
    }
    const current = this.store.deals[index];
    const updated = {
      ...current,
      ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
      ...(body.value !== undefined ? { value: Number(body.value) } : {}),
      ...(body.currency !== undefined ? { currency: String(body.currency).trim().toUpperCase() } : {}),
      ...(body.stage !== undefined ? { stage: String(body.stage).trim() } : {}),
      ...(body.probability !== undefined ? { probability: Number(body.probability) } : {}),
      ...(body.companyId !== undefined
        ? { companyId: body.companyId === null ? null : String(body.companyId).trim() }
        : {}),
      ...(body.contactId !== undefined
        ? { contactId: body.contactId === null ? null : String(body.contactId).trim() }
        : {}),
      ...(body.closeDate !== undefined
        ? { closeDate: body.closeDate === null ? null : String(body.closeDate).trim() }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    this.store.deals[index] = updated;
    return updated;
  }

  remove(id) {
    const index = this.store.deals.findIndex((d) => d.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Deal not found', { id });
    }
    this.store.deals.splice(index, 1);
    return { deleted: true, id };
  }
}
