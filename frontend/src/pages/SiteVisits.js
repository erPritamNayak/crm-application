import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';

import { API_ENDPOINT } from '@/lib/apiConfig';
import { getApiErrorMessage } from '@/lib/apiErrors';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { CgwAttachmentPreviewDialog } from '@/components/CgwAttachmentPreviewDialog';

// --------------------------------------------------
// Constants
// --------------------------------------------------

const auth = () => ({
  headers: {
    Authorization: `Bearer ${localStorage.getItem('token')}`,
  },
});

const STATUS = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
};

const SELECT =
  'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

const PAGE_SIZE = 25;

const INITIAL_FILTERS = {
  q: '',
  status: '',
  source_type: '',
  date_from: '',
  date_to: '',
  mine: false,
};

const CARDS = [
  ['total', 'Total'],
  ['scheduled', 'Scheduled'],
  ['in_progress', 'In progress'],
  ['done', 'Done'],
  ['cancelled', 'Cancelled'],
  ['today', 'Today'],
];

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN') : '-';

// --------------------------------------------------
// API error handling
// --------------------------------------------------

const handleApiError = (error, fallback) => {
  const status = error.response?.status;

  if (status === 401) {
    toast.error('Session expired. Please login again.');
    return;
  }

  if (status === 403) {
    toast.error('You do not have permission to access this visit.');
    return;
  }

  if (status === 404) {
    toast.error('Site visit not found.');
    return;
  }

  if (status === 409) {
    toast.error('This site visit has been cancelled and cannot be updated.');
    return;
  }

  if (status === 422) {
    toast.error(
      getApiErrorMessage(error, 'Invalid field value or visit status.')
    );
    return;
  }

  toast.error(getApiErrorMessage(error, fallback));
};

// --------------------------------------------------
// Main component
// --------------------------------------------------

export function SiteVisits({ isTechnician = false }) {
  // Filters
  const [filters, setFilters] = useState(() => ({
    ...INITIAL_FILTERS,
    mine: isTechnician,
  }));

  const [page, setPage] = useState(1);

  // List data
  const [data, setData] = useState({
    items: [],
    total: 0,
  });

  // Statistics
  const [stats, setStats] = useState({});

  // Loading states
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Selected visit
  const [visit, setVisit] = useState(null);

  // Attachment preview
  const [photo, setPhoto] = useState(null);

  // Prevent stale API responses
  const requestId = useRef(0);

  // Date validation
  const badRange =
    Boolean(filters.date_from) &&
    Boolean(filters.date_to) &&
    filters.date_from > filters.date_to;

  // --------------------------------------------------
  // Load site visits and statistics
  // --------------------------------------------------

  const load = useCallback(async () => {
    if (badRange) {
      setLoading(false);
      return;
    }

    const current = ++requestId.current;

    setLoading(true);

    try {
      // Remove empty filters.
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== '' && value !== false)
      );

      const [list, counts] = await Promise.all([
        axios.get(`${API_ENDPOINT}/site-visits`, {
          ...auth(),
          params: {
            ...params,
            page,
            page_size: PAGE_SIZE,
          },
        }),

        axios.get(`${API_ENDPOINT}/site-visits/stats`, auth()),
      ]);

      // Ignore outdated requests.
      if (current !== requestId.current) return;

      setData({
        items: list.data.items || [],
        total: list.data.total || 0,
      });

      setStats(counts.data || {});
    } catch (error) {
      if (current === requestId.current) {
        handleApiError(error, 'Failed to load site visits');
      }
    } finally {
      if (current === requestId.current) {
        setLoading(false);
      }
    }
  }, [filters, page, badRange]);

  // --------------------------------------------------
  // Initial load and filter debounce
  // --------------------------------------------------

  useEffect(() => {
    if (badRange) {
      requestId.current += 1;
      setLoading(false);
      return;
    }

    const timer = setTimeout(() => {
      load();
    }, 300);

    return () => clearTimeout(timer);
  }, [load, badRange]);

  // --------------------------------------------------
  // Filter handlers
  // --------------------------------------------------

  const changeFilter = (key, value) => {
    setFilters((previous) => ({
      ...previous,
      [key]: value,
    }));

    setPage(1);
  };

  const clearFilters = () => {
    setFilters({
      ...INITIAL_FILTERS,
      mine: isTechnician,
    });

    setPage(1);
  };

  // --------------------------------------------------
  // Visit form handlers
  // --------------------------------------------------

  const change = (key) => (event) => {
    setVisit((previous) => ({
      ...previous,
      [key]: event.target.value,
    }));
  };

  const close = () => {
    if (!saving) {
      setVisit(null);
    }
  };

  // --------------------------------------------------
  // Open visit details
  // --------------------------------------------------

  const openVisit = async (id) => {
    try {
      const response = await axios.get(
        `${API_ENDPOINT}/site-visits/${id}`,
        auth()
      );

      setVisit(response.data);
    } catch (error) {
      handleApiError(error, 'Failed to load visit details');
    }
  };

  // --------------------------------------------------
  // Update site visit
  // --------------------------------------------------

  const saveVisit = async () => {
    if (!visit || saving) return;

    // Validate check-in and check-out.
    if (
      visit.check_in &&
      visit.check_out &&
      visit.check_out < visit.check_in
    ) {
      toast.error(
        'Check-out time cannot be earlier than check-in time.'
      );
      return;
    }

    // Prevent editing cancelled visits.
    if (visit.status === 'cancelled') {
      toast.error('Cancelled visits cannot be edited.');
      return;
    }

    setSaving(true);

    const {
      status,
      findings,
      remarks,
      actual_date,
      check_in,
      check_out,
    } = visit;

    try {
      await axios.put(
        `${API_ENDPOINT}/site-visits/${visit.id}`,
        {
          status,
          findings,
          remarks,
          actual_date,
          check_in,
          check_out,
        },
        auth()
      );

      toast.success('Site visit updated successfully.');

      setVisit(null);

      // Refresh the list and statistics.
      await load();
    } catch (error) {
      handleApiError(error, 'Failed to update site visit');

      // A 409 means the visit is cancelled.
      if (error.response?.status === 409) {
        setVisit(null);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  // --------------------------------------------------
  // Pagination
  // --------------------------------------------------

  const totalPages = Math.max(
    1,
    Math.ceil(data.total / PAGE_SIZE)
  );

  // --------------------------------------------------
  // Cancelled visit restriction
  // --------------------------------------------------

  const locked = visit?.status === 'cancelled';

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <div className="space-y-6">

      {/* Header */}

      <div className="flex flex-wrap items-center justify-between gap-3">

        <p className="text-sm text-muted-foreground">
          View and manage assigned site visits.
        </p>

        <Button
          variant="outline"
          onClick={load}
          disabled={loading || badRange}
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </Button>

      </div>

      {/* Statistics cards */}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">

        {CARDS.map(([key, label]) => (
          <div
            key={key}
            className="rounded-lg border bg-card p-4"
          >
            <p className="text-sm text-muted-foreground">
              {label}
            </p>

            <p className="mt-1 text-2xl font-semibold">
              {stats[key] ?? 0}
            </p>
          </div>
        ))}

      </div>

      {/* Filters */}

      <div className="space-y-4 rounded-lg border bg-card p-4">

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">

          {/* Search */}

          <Input
            className="lg:col-span-2"
            aria-label="Search"
            placeholder="Search code, customer, phone, address..."
            value={filters.q}
            onChange={(event) =>
              changeFilter('q', event.target.value)
            }
          />

          {/* Status */}

          <select
            className={SELECT}
            aria-label="Status"
            value={filters.status}
            onChange={(event) =>
              changeFilter('status', event.target.value)
            }
          >
            <option value="">All statuses</option>

            {Object.entries(STATUS).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}

          </select>

          {/* Source type */}

          <select
            className={SELECT}
            aria-label="Source"
            value={filters.source_type}
            onChange={(event) =>
              changeFilter('source_type', event.target.value)
            }
          >
            <option value="">All sources</option>
            <option value="lead">Lead</option>
            <option value="service">Service</option>
          </select>

          {/* Clear filters */}

          <Button
            variant="outline"
            onClick={clearFilters}
          >
            Clear filters
          </Button>

        </div>

        {/* Date filters */}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">

          <label className="block text-sm font-medium">
            Visit date from

            <Input
              type="date"
              value={filters.date_from}
              onChange={(event) =>
                changeFilter('date_from', event.target.value)
              }
            />

          </label>

          <label className="block text-sm font-medium">
            Visit date to

            <Input
              type="date"
              value={filters.date_to}
              onChange={(event) =>
                changeFilter('date_to', event.target.value)
              }
            />

          </label>

          {/* Mine filter */}

          <label className="flex items-center gap-2 self-end pb-2 text-sm">

            <input
              type="checkbox"
              checked={filters.mine}
              onChange={(event) =>
                changeFilter('mine', event.target.checked)
              }
            />

            Show only my visits

          </label>

        </div>

        {/* Date validation */}

        {badRange && (
          <p className="text-sm text-destructive">
            From date cannot be later than To date.
          </p>
        )}

      </div>

      {/* Visit records */}

      <div className="overflow-hidden rounded-lg border bg-card">

        <div className="flex justify-between border-b p-4">

          <h2 className="font-semibold">
            Visit records
          </h2>

          <span className="text-sm text-muted-foreground">
            {data.total} records
          </span>

        </div>

        {/* Loading / empty state */}

        {loading || data.items.length === 0 ? (

          <p className="p-8 text-center text-sm text-muted-foreground">

            {loading
              ? 'Loading site visits...'
              : 'No site visits found.'}

          </p>

        ) : (

          <div className="overflow-x-auto">

            <table className="w-full text-sm">

              <thead className="bg-muted/50">

                <tr className="text-left">

                  {[
                    'Visit code',
                    'Customer',
                    'Visit date',
                    'Technician',
                    'Source',
                    'Status',
                    'Action',
                  ].map((heading) => (
                    <th
                      key={heading}
                      className="p-3"
                    >
                      {heading}
                    </th>
                  ))}

                </tr>

              </thead>

              <tbody>

                {data.items.map((item) => (

                  <tr
                    key={item.id}
                    className="border-t hover:bg-muted/30"
                  >

                    <td className="whitespace-nowrap p-3 font-medium">
                      {item.visit_code}
                    </td>

                    <td className="p-3">
                      {item.customer_name || '-'}
                    </td>

                    <td className="whitespace-nowrap p-3">
                      {formatDate(item.visit_date)}
                    </td>

                    <td className="p-3">
                      {item.technician_name || '-'}
                    </td>

                    <td className="p-3 capitalize">
                      {item.source_type || '-'}
                    </td>

                    <td className="whitespace-nowrap p-3">

                      <span className="rounded-full bg-muted px-2 py-1 text-xs">
                        {STATUS[item.status] || item.status}
                      </span>

                    </td>

                    <td className="p-3">

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openVisit(item.id)}
                      >
                        View
                      </Button>

                    </td>

                  </tr>

                ))}

              </tbody>

            </table>

          </div>

        )}

        {/* Pagination */}

        <div className="flex items-center justify-between border-t p-4">

          <p className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </p>

          <div className="flex gap-2">

            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1 || loading}
              onClick={() =>
                setPage((previous) => previous - 1)
              }
            >
              Previous
            </Button>

            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages || loading}
              onClick={() =>
                setPage((previous) => previous + 1)
              }
            >
              Next
            </Button>

          </div>

        </div>

      </div>

      {/* Visit details sheet */}

      <Sheet
        open={Boolean(visit)}
        onOpenChange={(open) => !open && close()}
      >

        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">

          {visit && (

            <div className="space-y-5">

              <SheetHeader>

                <SheetTitle>
                  Site Visit - {visit.visit_code}
                </SheetTitle>

              </SheetHeader>

              {/* Cancelled warning */}

              {locked && (

                <p className="text-sm text-destructive">
                  This visit has been cancelled. It cannot be edited.
                </p>

              )}

              {/* Visit information */}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">

                {[
                  ['Customer', visit.customer_name],
                  ['Contact', visit.contact_name],
                  ['Phone', visit.phone],
                  ['Email', visit.email],
                  ['Technician', visit.technician_name],
                  ['Assignee role', visit.assignee_role],
                  ['Visit date', formatDate(visit.visit_date)],
                  ['Visit time', visit.visit_time],
                  ['Source type', visit.source_type],
                  ['Source reference', visit.source_ref],
                  ['Purpose', visit.purpose],
                  ['Product', visit.product_name],

                  [
                    'Site address',
                    [
                      visit.site_address,
                      visit.city,
                      visit.state,
                      visit.pincode,
                    ]
                      .filter(Boolean)
                      .join(', '),
                  ],

                  ['Assigned by', visit.assigned_by_name],

                  [
                    'Assigned at',
                    visit.assigned_at
                      ? new Date(visit.assigned_at).toLocaleString('en-IN')
                      : '-',
                  ],

                ].map(([label, value]) => (

                  <div key={label}>

                    <p className="text-sm text-muted-foreground">
                      {label}
                    </p>

                    <p className="break-words text-sm font-medium">
                      {value || '-'}
                    </p>

                  </div>

                ))}

              </div>

              {/* Source record link */}

              {visit.source_id && (

                <Link
                  className="text-sm font-medium text-primary underline"
                  to={
                    visit.source_type === 'lead'
                      ? `/viewlead/${visit.source_id}`
                      : `/service-maintenance/${visit.source_id}`
                  }
                >
                  Open {visit.source_type === 'lead' ? 'Lead' : 'Service'} record
                </Link>

              )}

              {/* Status */}

              <label className="block text-sm font-medium">

                Status

                <select
                  className={SELECT}
                  value={visit.status}
                  disabled={locked}
                  onChange={change('status')}
                >

                  {Object.entries(STATUS)
                    .filter(([key]) => key !== 'cancelled')
                    .map(([key, value]) => (

                      <option key={key} value={key}>
                        {value}
                      </option>

                    ))}

                </select>

              </label>

              {/* Actual date and attendance times */}

              {[
                ['actual_date', 'Actual visit date', 'date'],
                ['check_in', 'Check-in', 'time'],
                ['check_out', 'Check-out', 'time'],
              ].map(([key, label, type]) => (

                <label
                  key={key}
                  className="block text-sm font-medium"
                >

                  {label}

                  <Input
                    type={type}
                    value={visit[key] || ''}
                    disabled={locked}
                    onChange={change(key)}
                  />

                </label>

              ))}

              {/* Findings */}

              <label className="block text-sm font-medium">

                Findings

                <Textarea
                  rows={4}
                  maxLength={4000}
                  value={visit.findings || ''}
                  disabled={locked}
                  onChange={change('findings')}
                />

              </label>

              {/* Remarks */}

              <label className="block text-sm font-medium">

                Remarks

                <Textarea
                  rows={3}
                  maxLength={1000}
                  value={visit.remarks || ''}
                  disabled={locked}
                  onChange={change('remarks')}
                />

              </label>

              {/* Photos */}

              <section className="space-y-2">

                <h3 className="font-semibold">
                  Photos
                </h3>

                {!visit.photos?.length && (

                  <p className="text-sm text-muted-foreground">
                    No photos attached
                  </p>

                )}

                <div className="flex flex-wrap gap-2">

                  {visit.photos?.map((photoItem) => (

                    <Button
                      key={photoItem.id}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPhoto({
                          url: photoItem.file_url,
                          file_name: photoItem.file_name,
                          mime_type: photoItem.file_type,
                        })
                      }
                    >
                      {photoItem.file_name || 'Photo'}
                    </Button>

                  ))}

                </div>

              </section>

              {/* Actions */}

              <div className="flex justify-end gap-2 border-t pt-4">

                <Button
                  variant="outline"
                  onClick={close}
                  disabled={saving}
                >
                  Close
                </Button>

                <Button
                  onClick={saveVisit}
                  disabled={saving || locked}
                >
                  {saving ? 'Saving...' : 'Save changes'}
                </Button>

              </div>

            </div>

          )}

          {/* Attachment preview */}

          <CgwAttachmentPreviewDialog
            open={Boolean(photo)}
            onOpenChange={(open) => !open && setPhoto(null)}
            attachment={photo}
          />

        </SheetContent>

      </Sheet>

    </div>
  );
}
