copy from agenda
- google/fb/whatever 
- cu e mail

Daca nu esti logat, mai poti crea?
--da -> s-ar putea sa trebuiasca sa creez trees without users
sau sa storezi direct by treeid

Is this model of the data a good idea? or should we have unsigned users? any other idea?
| Key | Sort key | Privacy |
|---|---|---|
| `USER#{id}` | `TREE#{id}`  | private|
| `USER#{id}` | `TREE#{id}`  | shared|
| `USER#{id}` | `TREE#{id}`  | public|
| `TREE#{id}` | | public|