import { createUploadActions, photoUploadErrorMessage } from './uploadActions';


describe('upload actions project identity', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('sends projectId when the project name has one exact match', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => ({ url: '/files/10' }),
    });
    const actions = createUploadActions({
      API: '',
      activePage: 'projects',
      activeProjectTab: 'documents',
      expandedProject: '',
      masterProjectId: '',
      projects: [{ id: 17, name: 'Лицей' }],
    });

    await actions.uploadPhoto(new File(['photo'], 'photo.jpg', { type: 'image/jpeg' }), {
      projectName: 'Лицей',
      context: 'project-documents',
    });

    const request = global.fetch.mock.calls[0][1];
    expect(request.body.get('projectName')).toBe('Лицей');
    expect(request.body.get('projectId')).toBe('17');
  });

  test('does not guess projectId for a non-project or duplicate name', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => ({ url: '/files/11' }),
    });
    const actions = createUploadActions({
      API: '',
      activePage: 'crm',
      activeProjectTab: '',
      expandedProject: '',
      masterProjectId: '',
      projects: [{ id: 21, name: 'Дубль' }, { id: 22, name: 'Дубль' }],
    });

    await actions.uploadPhoto(new File(['doc'], 'doc.pdf', { type: 'application/pdf' }), {
      projectName: 'CRM',
      context: 'crm-documents',
    });
    const crmRequest = global.fetch.mock.calls[0][1];
    expect(crmRequest.body.get('projectId')).toBeNull();

    await actions.uploadPhoto(new File(['doc'], 'doc.pdf', { type: 'application/pdf' }), {
      projectName: 'Дубль',
      context: 'project-documents',
    });
    const duplicateRequest = global.fetch.mock.calls[1][1];
    expect(duplicateRequest.body.get('projectId')).toBeNull();
  });

  test('keeps a company-level upload outside the previously opened project', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      json: async () => ({url: '/files/company-chat'}),
    });
    const actions = createUploadActions({
      API: '',
      activePage: 'companychat',
      activeProjectTab: 'documents',
      expandedProject: 17,
      masterProjectId: 17,
      projects: [{id: 17, name: 'Лицей'}],
    });

    await actions.uploadPhoto(new File(['photo'], 'chat.jpg', {type: 'image/jpeg'}), {
      context: 'company-chat',
      projectScoped: false,
    });

    const request = global.fetch.mock.calls[0][1];
    expect(request.body.get('context')).toBe('company-chat');
    expect(request.body.get('projectName')).toBeNull();
    expect(request.body.get('projectId')).toBeNull();
  });

  test('returns protected content URL by default for every new upload', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({
        json: async () => ({
          url: '/uploads/company-4/file.pdf',
          contentUrl: '/tenant-files/31/content',
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({
          url: '/uploads/company-4/file.pdf',
          contentUrl: '/tenant-files/32/content',
        }),
      })
      .mockResolvedValueOnce({
        json: async () => ({url: '/uploads/company-4/legacy.pdf'}),
      });
    const actions = createUploadActions({
      API: '',
      activePage: 'projects',
      activeProjectTab: 'letters',
      expandedProject: '',
      masterProjectId: '',
      projects: [{id: 17, name: 'Лицей'}],
    });
    const file = new File(['letter'], 'letter.pdf', {type: 'application/pdf'});

    const protectedByDefault = await actions.uploadPhoto(file, {projectId: 17});
    const protectedUrl = await actions.uploadPhoto(file, {projectId: 17, preferProtectedUrl: true});
    const protectedFallback = await actions.uploadPhoto(file, {projectId: 17, preferProtectedUrl: true});

    expect(protectedByDefault).toBe('/tenant-files/31/content');
    expect(protectedUrl).toBe('/tenant-files/32/content');
    expect(protectedFallback).toBe('/uploads/company-4/legacy.pdf');
  });

  test('pins an upload to the explicitly selected company', async () => {
    global.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>({contentUrl:'/tenant-files/41/content'})});
    const actions=createUploadActions({API:'',activePage:'projects',activeProjectTab:'letters',
      expandedProject:17,masterProjectId:'',projects:[{id:17,name:'Лицей'}]});
    await actions.uploadPhoto(new File(['letter'],'letter.pdf'),{projectId:17,companyId:12,context:'project-letters'});
    expect(global.fetch.mock.calls[0][1].headers).toEqual({'X-Company-Id':'12','X-Company-Mode':'company'});
  });

  test('keeps a failed upload quiet unless the master photo field asked for the error', async () => {
    global.fetch = jest.fn().mockResolvedValue({ok: false, status: 500, json: async () => ({detail: 'сервер'})});
    const actions = createUploadActions({API: '', projects: []});
    const file = new File(['photo'], 'photo.jpg', {type: 'image/jpeg'});
    await expect(actions.uploadPhoto(file, {surfaceError: false})).resolves.toBe('');
    await expect(actions.uploadPhoto(file, {surfaceError: true})).rejects.toThrow('сервер');
  });

  test('explains a too-large phone photo and a dropped connection in Russian', async () => {
    expect(photoUploadErrorMessage({tooLarge: true})).toMatch(/слишком большое/);
    expect(photoUploadErrorMessage({aborted: true})).toMatch(/Проверьте связь/);
    const actions = createUploadActions({API: '', projects: []});
    const huge = new File(['x'], 'IMG_1.HEIC', {type: 'image/heic'});
    Object.defineProperty(huge, 'size', {value: 50 * 1024 * 1024 + 1});
    global.fetch = jest.fn();
    await expect(actions.uploadPhoto(huge, {surfaceError: true, companyId: 4})).rejects.toThrow(/слишком большое/);
    expect(global.fetch).not.toHaveBeenCalled();

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({contentUrl: '/tenant-files/9/content'}),
    });
    const heic = new File(['heic'], 'IMG_2.HEIC', {type: 'image/heic'});
    await expect(actions.uploadPhoto(heic, {surfaceError: true, companyId: 4})).resolves.toBe('/tenant-files/9/content');
    expect(global.fetch.mock.calls[0][1].headers).toEqual({'X-Company-Id': '4', 'X-Company-Mode': 'company'});
    expect(global.fetch.mock.calls[0][1].body.get('file').name).toBe('IMG_2.HEIC');
  });

  test('keeps earlier photos when a later phone upload fails', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ok: true, json: async () => ({url: '/tenant-files/1/content'})})
      .mockResolvedValueOnce({ok: false, status: 413, json: async () => ({detail: 'Файл слишком большой'})});
    const actions = createUploadActions({API: '', projects: []});
    const files = [
      new File(['a'], 'a.jpg', {type: 'image/jpeg'}),
      new File(['b'], 'b.jpg', {type: 'image/jpeg'}),
    ];
    await expect(actions.appendPhotos('/tenant-files/0/content', files, {surfaceError: true, companyId: 3}))
      .rejects.toMatchObject({
        message: expect.stringMatching(/слишком большое/),
        partialValue: '/tenant-files/0/content,/tenant-files/1/content',
        remainingFiles: [files[1]],
      });
  });
});
