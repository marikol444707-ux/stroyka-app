                with scope.transaction(_current_user, request, ('заказчик',), write=True) as (cur, actors):
                    if len(actors) != 1 or actors[0].get('role') != 'заказчик':
                        raise HTTPException(403, 'Подписать КС может только заказчик')
                    actor = actors[0]
                    scope.record(cur, actor, table, id, ('заказчик',))
                    file_id = data.get('fileId')
                    try:
                        file_id = int(file_id)
                    except (TypeError, ValueError):
                        raise HTTPException(422, 'Нужен защищённый файл подписанного КС')
                    if file_id <= 0:
                        raise HTTPException(422, 'Нужен защищённый файл подписанного КС')
                    cur.execute('''SELECT d.company_id,d.project_id,d.side,d.doc_type,d.sign_status,d.archived_at,
                                         p.client_id
                                    FROM project_documents d
                                    JOIN projects p ON p.id=d.project_id AND p.company_id=d.company_id
                                   WHERE d.id=%s FOR UPDATE''', (id,))
                    row = cur.fetchone()
                    row = row if isinstance(row, dict) else dict(zip(
                        ('company_id','project_id','side','doc_type','sign_status','archived_at','client_id'), row or ()))
                    if (not row or row.get('archived_at')
                            or row.get('side') != 'customer'
                            or str(row.get('doc_type') or '').casefold() not in ('акт кс-2','акт кс-3')
                            or str(row.get('sign_status') or '') not in ('Не подписан','На подписи')):
                        raise HTTPException(409, 'Этот КС уже подписан или недоступен для подписи')
                    cur.execute('''SELECT id FROM file_ownership
                                     WHERE id=%s AND company_id=%s AND project_id=%s
                                       AND uploaded_by_id=%s AND context='customer-request'
                                       AND COALESCE(deletion_status,'active')='active' FOR UPDATE''',
                                (file_id, row['company_id'], row['project_id'], actor.get('id')))
                    if not cur.fetchone():
                        raise HTTPException(403, 'Загрузите свой файл для выбранного объекта')
                    url = f'/tenant-files/{file_id}/content'
                    cur.execute("UPDATE project_documents SET scan_url=%s,sign_status='На подписи' WHERE id=%s",
                                (url, id))
                    cur.execute('UPDATE file_ownership SET retained_at=COALESCE(retained_at,NOW()) WHERE id=%s',
                                (file_id,))
                return {'ok': True, 'id': id, 'signStatus': 'На подписи'}

        @app.delete(path+'/{id}')
        def delete_record(id: int, _current_user: dict = Depends(authenticated), request: Request = None):
            scope = deps['record_scope']
            with scope.transaction(_current_user, request, write_roles, write=True) as (cur, actors):
                scope.record(cur, actors[0], table, id, write_roles)
                if table == 'project_documents':
                    cur.execute('SELECT party_snapshot_json FROM project_documents WHERE id=%s', (id,))
                    frozen = cur.fetchone()