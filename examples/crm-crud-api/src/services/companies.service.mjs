import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/http.mjs';

export class CompaniesService {
  constructor(store) {
    this.store = store;
  }

  list(filters = {}) {
    const q = (filters.q || '').trim().toLowerCase();
    const industry = (filters.industry || '').trim().toLowerCase();
    const status = (filters.status || '').trim().toLowerCase();

    return this.store.companies.filter((company) => {
      if (q) {
        const matches = [company.name, company.domain, company.industry, company.city, company.country]
          .some((field) => String(field || '').toLowerCase().includes(q));
        if (!matches) return false;
      }
      if (industry && String(company.industry || '').toLowerCase() !== industry) {
        return false;
      }
      if (status && String(company.status || '').toLowerCase() !== status) {
        return false;
      }
      return true;
    });
  }

  getById(id) {
    const company = this.store.companies.find((c) => c.id === id);
    if (!company) {
      throw new HttpError(404, 'Company not found', { id });
    }
    return company;
  }

  create(body) {
    if (!body.name || !String(body.name).trim()) {
      throw new HttpError(400, 'Field "name" is required');
    }
    const now = new Date().toISOString();
    const company = {
      id: `cmp-${randomUUID().slice(0, 8)}`,
      name: String(body.name).trim(),
      domain: body.domain ? String(body.domain).trim() : '',
      industry: body.industry ? String(body.industry).trim() : 'General',
      size: body.size ? String(body.size).trim() : '1-10',
      status: body.status ? String(body.status).trim() : 'prospect',
      city: body.city ? String(body.city).trim() : '',
      country: body.country ? String(body.country).trim() : '',
      createdAt: now,
      updatedAt: now,
    };
    this.store.companies.push(company);
    return company;
  }

  replace(id, body) {
    const index = this.store.companies.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Company not found', { id });
    }
    if (!body.name || !String(body.name).trim()) {
      throw new HttpError(400, 'Field "name" is required for PUT');
    }
    const current = this.store.companies[index];
    const replaced = {
      id: current.id,
      name: String(body.name).trim(),
      domain: body.domain ? String(body.domain).trim() : '',
      industry: body.industry ? String(body.industry).trim() : 'General',
      size: body.size ? String(body.size).trim() : '1-10',
      status: body.status ? String(body.status).trim() : 'prospect',
      city: body.city ? String(body.city).trim() : '',
      country: body.country ? String(body.country).trim() : '',
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.store.companies[index] = replaced;
    return replaced;
  }

  patch(id, body) {
    const index = this.store.companies.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Company not found', { id });
    }
    const current = this.store.companies[index];
    const updated = {
      ...current,
      ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
      ...(body.domain !== undefined ? { domain: String(body.domain).trim() } : {}),
      ...(body.industry !== undefined ? { industry: String(body.industry).trim() } : {}),
      ...(body.size !== undefined ? { size: String(body.size).trim() } : {}),
      ...(body.status !== undefined ? { status: String(body.status).trim() } : {}),
      ...(body.city !== undefined ? { city: String(body.city).trim() } : {}),
      ...(body.country !== undefined ? { country: String(body.country).trim() } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.store.companies[index] = updated;
    return updated;
  }

  remove(id) {
    const index = this.store.companies.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Company not found', { id });
    }
    this.store.companies.splice(index, 1);
    return { deleted: true, id };
  }
}
