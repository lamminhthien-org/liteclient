import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/http.mjs';

export class ContactsService {
  constructor(store) {
    this.store = store;
  }

  list(filters = {}) {
    const q = (filters.q || '').trim().toLowerCase();
    const stage = (filters.stage || '').trim().toLowerCase();
    const companyId = (filters.companyId || '').trim();

    return this.store.contacts.filter((contact) => {
      if (q) {
        const matches = [contact.name, contact.email, contact.company, contact.title, contact.stage]
          .some((field) => String(field || '').toLowerCase().includes(q));
        if (!matches) return false;
      }
      if (stage && String(contact.stage || '').toLowerCase() !== stage) {
        return false;
      }
      if (companyId && contact.companyId !== companyId) {
        return false;
      }
      return true;
    });
  }

  getById(id) {
    const contact = this.store.contacts.find((c) => c.id === id);
    if (!contact) {
      throw new HttpError(404, 'Contact not found', { id });
    }
    return contact;
  }

  create(body) {
    if (!body.name || !body.email) {
      throw new HttpError(400, 'Fields "name" and "email" are required');
    }
    const now = new Date().toISOString();
    const contact = {
      id: `cnt-${randomUUID().slice(0, 8)}`,
      name: String(body.name).trim(),
      email: String(body.email).trim(),
      phone: body.phone ? String(body.phone).trim() : '',
      title: body.title ? String(body.title).trim() : '',
      companyId: body.companyId ? String(body.companyId).trim() : null,
      company: body.company ? String(body.company).trim() : '',
      stage: body.stage ? String(body.stage).trim() : 'lead',
      createdAt: now,
      updatedAt: now,
    };
    this.store.contacts.push(contact);
    return contact;
  }

  replace(id, body) {
    const index = this.store.contacts.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Contact not found', { id });
    }
    if (!body.name || !body.email) {
      throw new HttpError(400, 'Fields "name" and "email" are required for PUT');
    }
    const current = this.store.contacts[index];
    const replaced = {
      id: current.id,
      name: String(body.name).trim(),
      email: String(body.email).trim(),
      phone: body.phone ? String(body.phone).trim() : '',
      title: body.title ? String(body.title).trim() : '',
      companyId: body.companyId ? String(body.companyId).trim() : null,
      company: body.company ? String(body.company).trim() : '',
      stage: body.stage ? String(body.stage).trim() : 'lead',
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.store.contacts[index] = replaced;
    return replaced;
  }

  patch(id, body) {
    const index = this.store.contacts.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Contact not found', { id });
    }
    const current = this.store.contacts[index];
    const updated = {
      ...current,
      ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
      ...(body.email !== undefined ? { email: String(body.email).trim() } : {}),
      ...(body.phone !== undefined ? { phone: String(body.phone).trim() } : {}),
      ...(body.title !== undefined ? { title: String(body.title).trim() } : {}),
      ...(body.companyId !== undefined
        ? { companyId: body.companyId === null ? null : String(body.companyId).trim() }
        : {}),
      ...(body.company !== undefined ? { company: String(body.company).trim() } : {}),
      ...(body.stage !== undefined ? { stage: String(body.stage).trim() } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.store.contacts[index] = updated;
    return updated;
  }

  remove(id) {
    const index = this.store.contacts.findIndex((c) => c.id === id);
    if (index === -1) {
      throw new HttpError(404, 'Contact not found', { id });
    }
    this.store.contacts.splice(index, 1);
    return { deleted: true, id };
  }
}
